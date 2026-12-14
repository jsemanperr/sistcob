import tempfile
import unittest
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import main


def peticion_falsa(ip: str, headers=None):
    return SimpleNamespace(headers=headers or {}, client=SimpleNamespace(host=ip))


class BloqueoLoginTests(unittest.TestCase):
    def setUp(self):
        main._INTENTOS_LOGIN.clear()

    def tearDown(self):
        main._INTENTOS_LOGIN.clear()

    def test_bloquea_un_correo_tras_varios_fallos(self):
        req = peticion_falsa("203.0.113.5")
        for _ in range(main.settings.login_max_intentos):
            main.verificar_bloqueo_login(req, "caja@tienda.mx")
            main.registrar_fallo_login(req, "caja@tienda.mx")
        with self.assertRaises(main.HTTPException) as error:
            main.verificar_bloqueo_login(req, "caja@tienda.mx")
        self.assertEqual(error.exception.status_code, 429)
        self.assertIn("Retry-After", error.exception.headers)

    def test_otro_correo_desde_la_misma_ip_sigue_entrando(self):
        req = peticion_falsa("203.0.113.6")
        for _ in range(main.settings.login_max_intentos):
            main.registrar_fallo_login(req, "uno@tienda.mx")
        main.verificar_bloqueo_login(req, "dos@tienda.mx")

    def test_la_ip_se_bloquea_si_prueba_muchos_correos(self):
        req = peticion_falsa("203.0.113.7")
        for n in range(main.settings.login_max_intentos * 4):
            main.registrar_fallo_login(req, f"u{n}@tienda.mx")
        with self.assertRaises(main.HTTPException):
            main.verificar_bloqueo_login(req, "nuevo@tienda.mx")

    def test_un_acceso_correcto_limpia_los_fallos_del_correo(self):
        req = peticion_falsa("203.0.113.8")
        for _ in range(main.settings.login_max_intentos - 1):
            main.registrar_fallo_login(req, "caja@tienda.mx")
        main.limpiar_fallos_login(req, "caja@tienda.mx")
        main.registrar_fallo_login(req, "caja@tienda.mx")
        main.verificar_bloqueo_login(req, "caja@tienda.mx")


class DominiosYCabecerasTests(unittest.TestCase):
    def test_origenes_incluyen_el_dominio_real(self):
        origenes = main.origenes_permitidos()
        self.assertIn("https://pos.jsemanper.win", origenes)
        self.assertIn("https://tools.jsemanper.win", origenes)

    def test_cabeceras_de_seguridad_y_redireccion_de_tools(self):
        cliente = TestClient(main.app)
        r = cliente.get("/", headers={"host": "tools.jsemanper.win"}, follow_redirects=False)
        self.assertEqual(r.status_code, 307)
        self.assertEqual(r.headers["location"], "/faker")
        self.assertEqual(r.headers["x-content-type-options"], "nosniff")
        self.assertIn("camera=(self)", r.headers["permissions-policy"])


class ResumenExternoTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.engine = create_engine(f"sqlite:///{Path(self.tempdir.name) / 'resumen.db'}")
        main.Base.metadata.create_all(self.engine)
        self.session = Session(self.engine)
        cajero = main.Usuario(nombre="Caja", email="caja@test.mx", rol="cajero", password_hash="x", activo=True)
        leche = main.Producto(codigo_barras="L1", nombre="Leche 1 L", precio_compra=Decimal("18"), precio_venta=Decimal("27"),
                              stock_actual=Decimal("2"), stock_minimo=Decimal("5"), unidad_medida="pieza", activo=True)
        pan = main.Producto(codigo_barras="P1", nombre="Pan", precio_compra=Decimal("30"), precio_venta=Decimal("45"),
                            stock_actual=Decimal("50"), stock_minimo=Decimal("5"), unidad_medida="pieza", activo=True)
        self.session.add_all([cajero, leche, pan])
        self.session.flush()
        venta = main.Venta(folio="V-1", fecha=datetime.now(timezone.utc), cajero_id=cajero.id, subtotal=Decimal("100"),
                           iva=Decimal("16"), total=Decimal("116"), metodo_pago="efectivo", estado="completada")
        cancelada = main.Venta(folio="V-2", fecha=datetime.now(timezone.utc), cajero_id=cajero.id, subtotal=Decimal("50"),
                               iva=Decimal("8"), total=Decimal("58"), metodo_pago="tarjeta", estado="cancelada")
        self.session.add_all([venta, cancelada])
        self.session.flush()
        self.session.add(main.DetalleVenta(venta_id=venta.id, producto_id=leche.id, cantidad=Decimal("2"),
                                           precio_unitario=Decimal("27"), subtotal=Decimal("54")))
        self.session.add(main.Pedido(folio="P-1", cliente_nombre="Ana", cliente_telefono="5555", subtotal=Decimal("10"),
                                     iva=Decimal("0"), total=Decimal("10"), estado="pendiente"))
        self.session.add(main.Pedido(folio="P-2", cliente_nombre="Bot", cliente_telefono="5555", subtotal=Decimal("10"),
                                     iva=Decimal("0"), total=Decimal("10"), estado="pendiente",
                                     notas=f"{main.SIMULACION_PREFIX} compra simulada"))
        self.session.commit()

    def tearDown(self):
        self.session.close()
        self.engine.dispose()
        self.tempdir.cleanup()

    def test_resumen_cuenta_solo_lo_real(self):
        r = main.resumen_externo(self.session, True)
        self.assertEqual(r["hoy"]["ventas"], 1)
        self.assertEqual(r["hoy"]["total"], 116.0)
        self.assertEqual(r["hoy"]["ticket_promedio"], 116.0)
        self.assertEqual(r["pedidos_pendientes"], 1)
        self.assertEqual([p["producto"] for p in r["stock_bajo"]], ["Leche 1 L"])
        self.assertEqual(r["mas_vendidos_semana"][0]["producto"], "Leche 1 L")
        self.assertFalse(r["caja_abierta"])

    def test_resumen_exige_llave(self):
        anterior = main.settings.pos_api_key
        main.settings.pos_api_key = "llave"
        try:
            with self.assertRaises(main.HTTPException) as error:
                main.validar_pos_api_key("otra")
            self.assertEqual(error.exception.status_code, 401)
        finally:
            main.settings.pos_api_key = anterior


if __name__ == "__main__":
    unittest.main()


class GranelYPedidosTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.engine = create_engine(f"sqlite:///{Path(self.tempdir.name) / 'granel.db'}")
        main.Base.metadata.create_all(self.engine)
        self.session = Session(self.engine)
        self.cajero = main.Usuario(nombre="Caja", email="caja2@test.mx", rol="cajero", password_hash="x", activo=True)
        self.jamon = main.Producto(codigo_barras="00123", nombre="Jamón de pierna", precio_compra=Decimal("90"), precio_venta=Decimal("180"),
                                   stock_actual=Decimal("5"), stock_minimo=Decimal("1"), unidad_medida="kg", activo=True)
        self.refresco = main.Producto(codigo_barras="R1", nombre="Refresco 600 ml", precio_compra=Decimal("10"), precio_venta=Decimal("18"),
                                      stock_actual=Decimal("30"), stock_minimo=Decimal("5"), unidad_medida="pieza", activo=True)
        self.session.add_all([self.cajero, self.jamon, self.refresco])
        self.session.commit()
        main._PEDIDOS_POR_IP.clear()

    def tearDown(self):
        main._PEDIDOS_POR_IP.clear()
        self.session.close()
        self.engine.dispose()
        self.tempdir.cleanup()

    def venta(self, producto, cantidad):
        data = main.VentaIn(items=[main.ItemVenta(producto_id=producto.id, cantidad=Decimal(cantidad))], metodo_pago="tarjeta")
        return main.crear_venta(data, self.session, self.cajero)

    def test_vende_a_granel_con_decimales(self):
        r = self.venta(self.jamon, "0.375")
        self.session.refresh(self.jamon)
        self.assertEqual(self.jamon.stock_actual, Decimal("4.625"))
        self.assertEqual(Decimal(str(r["subtotal"] if isinstance(r, dict) else r.subtotal)), Decimal("67.50"))

    def test_no_vende_media_pieza(self):
        with self.assertRaises(main.HTTPException) as error:
            self.venta(self.refresco, "1.5")
        self.assertEqual(error.exception.status_code, 400)
        self.assertIn("entera", error.exception.detail)

    def test_unidades_granel(self):
        self.assertTrue(main.es_unidad_granel("KG"))
        self.assertTrue(main.es_unidad_granel("litro"))
        self.assertFalse(main.es_unidad_granel("pieza"))
        self.assertFalse(main.es_unidad_granel(None))

    def test_limita_pedidos_por_ip(self):
        req = peticion_falsa("198.51.100.20")
        for n in range(main.PEDIDOS_MAX_POR_IP):
            main.limitar_pedidos_publicos(req, self.session, f"55000000{n:02d}")
        with self.assertRaises(main.HTTPException) as error:
            main.limitar_pedidos_publicos(req, self.session, "5511112222")
        self.assertEqual(error.exception.status_code, 429)

    def test_limita_pedidos_pendientes_por_telefono(self):
        for n in range(main.PEDIDOS_PENDIENTES_MAX_POR_TELEFONO):
            self.session.add(main.Pedido(folio=f"P-T{n}", cliente_nombre="Ana", cliente_telefono="+52 55-1234-5678",
                                         subtotal=Decimal("10"), iva=Decimal("0"), total=Decimal("10"), estado="pendiente"))
        self.session.commit()
        with self.assertRaises(main.HTTPException) as error:
            main.limitar_pedidos_publicos(peticion_falsa("198.51.100.21"), self.session, "5512345678")
        self.assertIn("pendientes", error.exception.detail)
        main.limitar_pedidos_publicos(peticion_falsa("198.51.100.22"), self.session, "5599998888")


class IpRealTests(unittest.TestCase):
    """Nadie debe poder saltarse los límites inventando cabeceras."""

    def setUp(self):
        self._railway = main.os.environ.pop("RAILWAY_PROJECT_ID", None)

    def tearDown(self):
        main.os.environ.pop("RAILWAY_PROJECT_ID", None)
        if self._railway is not None:
            main.os.environ["RAILWAY_PROJECT_ID"] = self._railway

    def test_ignora_x_forwarded_for_y_cf_falsos(self):
        req = peticion_falsa("203.0.113.9", {"x-forwarded-for": "1.2.3.4", "cf-connecting-ip": "5.6.7.8", "x-real-ip": "9.9.9.9"})
        self.assertEqual(main._ip_cliente(req), "203.0.113.9")

    def test_en_railway_usa_x_real_ip(self):
        main.os.environ["RAILWAY_PROJECT_ID"] = "prueba"
        req = peticion_falsa("10.0.0.2", {"x-real-ip": "198.51.100.40", "x-forwarded-for": "1.2.3.4", "cf-connecting-ip": "5.6.7.8"})
        self.assertEqual(main._ip_cliente(req), "198.51.100.40")

    def test_cf_connecting_ip_solo_desde_cloudflare(self):
        main.os.environ["RAILWAY_PROJECT_ID"] = "prueba"
        req = peticion_falsa("10.0.0.2", {"x-real-ip": "172.70.10.1", "cf-connecting-ip": "198.51.100.41"})
        self.assertEqual(main._ip_cliente(req), "198.51.100.41")
        req = peticion_falsa("10.0.0.2", {"x-real-ip": "2606:4700::1", "cf-connecting-ip": "2001:db8::5"})
        self.assertEqual(main._ip_cliente(req), "2001:db8::5")

    def test_valores_basura_no_cuentan(self):
        main.os.environ["RAILWAY_PROJECT_ID"] = "prueba"
        req = peticion_falsa("203.0.113.10", {"x-real-ip": "no-es-ip"})
        self.assertEqual(main._ip_cliente(req), "203.0.113.10")
        req = peticion_falsa("203.0.113.11", {"x-real-ip": "172.70.10.1", "cf-connecting-ip": "<script>"})
        self.assertEqual(main._ip_cliente(req), "172.70.10.1")

    def test_cambiar_cabeceras_no_evita_el_bloqueo(self):
        main._INTENTOS_LOGIN.clear()
        try:
            for n in range(main.settings.login_max_intentos * 4):
                req = peticion_falsa("203.0.113.12", {"x-forwarded-for": f"10.1.{n}.1", "cf-connecting-ip": f"10.2.{n}.1"})
                main.registrar_fallo_login(req, f"u{n}@tienda.mx")
            with self.assertRaises(main.HTTPException):
                main.verificar_bloqueo_login(peticion_falsa("203.0.113.12", {"cf-connecting-ip": "10.9.9.9"}), "otro@tienda.mx")
        finally:
            main._INTENTOS_LOGIN.clear()


class CspYHstsTests(unittest.TestCase):
    def setUp(self):
        self.cliente = TestClient(main.app)

    def test_paginas_publicas_con_csp_estricta(self):
        r = self.cliente.get("/faker")
        csp = r.headers["content-security-policy"]
        self.assertIn("script-src 'self'", csp)
        self.assertNotIn("unsafe-inline' https://unpkg", csp)
        self.assertIn("frame-ancestors 'self'", csp)
        self.assertIn("object-src 'none'", csp)
        self.assertEqual(main.politica_csp("/tienda"), main.CSP_ESTRICTA)
        self.assertEqual(main.politica_csp("/comprobante/abc"), main.CSP_ESTRICTA)

    def test_panel_permite_sus_cdn(self):
        r = self.cliente.get("/dashboard")
        self.assertIn("https://cdn.jsdelivr.net", r.headers["content-security-policy"])
        self.assertIsNone(main.politica_csp("/docs"))

    def test_hsts_solo_en_https(self):
        self.assertNotIn("strict-transport-security", self.cliente.get("/faker").headers)
        r = self.cliente.get("/faker", headers={"x-forwarded-proto": "https"})
        self.assertIn("max-age=31536000", r.headers["strict-transport-security"])

    def test_plantillas_sin_scripts_en_linea(self):
        for plantilla in ("templates/tienda.html", "templates/index.html", "templates/faker.html"):
            contenido = Path(plantilla).read_text(encoding="utf-8")
            self.assertNotIn("<script>", contenido, plantilla)
        self.assertNotIn("onerror=", Path("static/tienda.js").read_text(encoding="utf-8"))

    def test_cdn_con_integridad(self):
        contenido = Path("templates/index.html").read_text(encoding="utf-8")
        for linea in contenido.splitlines():
            if "<script src=\"https://" in linea:
                self.assertIn("integrity=\"sha384-", linea)


class ClaveJwtTests(unittest.TestCase):
    def setUp(self):
        self._railway = main.os.environ.pop("RAILWAY_PROJECT_ID", None)
        self._clave = main.settings.jwt_secret_key

    def tearDown(self):
        main.os.environ.pop("RAILWAY_PROJECT_ID", None)
        if self._railway is not None:
            main.os.environ["RAILWAY_PROJECT_ID"] = self._railway
        main.settings.jwt_secret_key = self._clave

    def test_en_railway_no_acepta_tokens_con_la_clave_de_ejemplo(self):
        main.os.environ["RAILWAY_PROJECT_ID"] = "prueba"
        main.settings.jwt_secret_key = main.JWT_CLAVE_DE_EJEMPLO
        falso = main.jwt.encode({"sub": "1", "rol": "admin"}, main.JWT_CLAVE_DE_EJEMPLO, algorithm="HS256")
        with self.assertRaises(main.HTTPException) as error:
            main.usuario_actual(falso, session=None)
        self.assertEqual(error.exception.status_code, 401)

    def test_con_clave_propia_si_valida(self):
        main.os.environ["RAILWAY_PROJECT_ID"] = "prueba"
        main.settings.jwt_secret_key = "x" * 40
        self.assertFalse(main.clave_jwt_insegura())
