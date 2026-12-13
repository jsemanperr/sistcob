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


def peticion_falsa(ip: str):
    return SimpleNamespace(headers={"cf-connecting-ip": ip}, client=None)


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
