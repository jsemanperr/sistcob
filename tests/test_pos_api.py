import asyncio
from decimal import Decimal
from io import BytesIO
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import UploadFile
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import main


class PosApiTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.engine = create_engine(f"sqlite:///{Path(self.tempdir.name) / 'pos-test.db'}")
        main.Base.metadata.create_all(self.engine)
        self.session = Session(self.engine)
        self.admin_email_anterior = main.settings.admin_email
        self.api_key_anterior = main.settings.pos_api_key
        main.settings.admin_email = "api-test@example.test"
        self.admin = main.Usuario(
            nombre="Admin prueba",
            email=main.settings.admin_email,
            rol="admin",
            password_hash="no-se-usa-en-estas-pruebas",
            activo=True,
        )
        self.producto = main.Producto(
            codigo_barras="TEST-001",
            nombre="Producto de prueba",
            precio_compra=Decimal("5.00"),
            precio_venta=Decimal("10.00"),
            stock_actual=Decimal("10"),
            stock_minimo=Decimal("1"),
            unidad_medida="pieza",
            activo=True,
        )
        self.session.add_all([self.admin, self.producto])
        self.session.commit()
        main.settings.pos_api_key = "api-key-de-prueba"

    def tearDown(self):
        self.session.close()
        self.engine.dispose()
        self.tempdir.cleanup()
        main.settings.admin_email = self.admin_email_anterior
        main.settings.pos_api_key = self.api_key_anterior

    def test_clave_api_y_busqueda_de_productos(self):
        self.assertTrue(main.validar_pos_api_key("api-key-de-prueba"))
        with self.assertRaises(main.HTTPException) as error:
            main.validar_pos_api_key("incorrecta")
        self.assertEqual(error.exception.status_code, 401)

        productos = main.api_productos("test", self.session, True)
        self.assertEqual(len(productos), 1)
        self.assertEqual(productos[0].codigo_barras, "TEST-001")

    def test_venta_api_descuenta_existencia_y_guarda_cajero(self):
        solicitud = main.VentaIn(
            items=[{"producto_id": self.producto.id, "cantidad": 2}],
            metodo_pago="efectivo",
            efectivo_recibido=Decimal("25"),
        )

        resultado = main.api_venta(solicitud, self.session, True)

        self.assertEqual(resultado["total"], Decimal("23.20"))
        self.assertEqual(resultado["cambio"], Decimal("1.80"))
        self.session.refresh(self.producto)
        self.assertEqual(self.producto.stock_actual, Decimal("8.000"))

    def test_dashboard_suma_ventas_gastos_y_muestra_directorio(self):
        self.session.add(
            main.Cliente(
                nombre="Cliente del panel",
                email="panel@example.test",
                telefono="5551234567",
            )
        )
        self.session.add(
            main.Pedido(
                folio="P-PANEL-001",
                cliente_nombre="Cliente pedido web",
                cliente_telefono="5557654321",
                cliente_email="pedido@example.test",
                subtotal=Decimal("20.00"),
                iva=Decimal("3.20"),
                total=Decimal("23.20"),
                estado="pendiente",
            )
        )
        self.session.commit()
        main.api_venta(
            main.VentaIn(
                items=[{"producto_id": self.producto.id, "cantidad": 2}],
                metodo_pago="efectivo",
                efectivo_recibido=Decimal("25"),
            ),
            self.session,
            True,
        )
        gasto = main.GastoIn(
            concepto="Compra de insumos",
            categoria="Insumos",
            monto=Decimal("7.50"),
            fecha=main.hoy_local(),
        )
        main.registrar_gasto(gasto, self.session, self.admin)

        dashboard = main.reporte_dashboard(self.session, self.admin)

        self.assertEqual(dashboard["hoy"]["ventas"], 1)
        self.assertEqual(dashboard["hoy"]["ingresos"], Decimal("23.20"))
        self.assertEqual(dashboard["mes"]["gastos"], Decimal("7.50"))
        self.assertEqual(dashboard["mes"]["neto"], Decimal("15.70"))
        self.assertEqual(dashboard["hoy"]["pedidos_web"], 1)
        self.assertEqual(dashboard["pedidos_pendientes"], 1)
        self.assertEqual(dashboard["pedidos_recientes"][0]["correo"], "pedido@example.test")
        self.assertEqual(dashboard["clientes"]["con_correo"], 1)
        self.assertEqual(dashboard["clientes_recientes"][0]["correo"], "panel@example.test")
        self.assertEqual(dashboard["ultimas_ventas"][0]["cliente"], "No vinculado")
        self.assertEqual(main.listar_gastos(None, None, 100, self.session, self.admin)[0]["concepto"], "Compra de insumos")

    def test_gasto_rechaza_montos_no_positivos(self):
        with self.assertRaises(ValueError):
            main.GastoIn(
                concepto="Gasto inválido",
                categoria="Otros",
                monto=Decimal("0"),
            )

    def test_compras_simuladas_se_crean_en_una_ronda_atomica(self):
        cliente = main.Cliente(
            nombre="Cliente para simulación",
            email="simulacion@example.test",
            es_prueba=True,
        )
        producto = main.Producto(
            codigo_barras="SIM-001",
            nombre="Canasta de prueba",
            precio_compra=Decimal("40.00"),
            precio_venta=Decimal("100.00"),
            stock_actual=Decimal("100"),
            stock_minimo=Decimal("1"),
            unidad_medida="pieza",
            activo=True,
        )
        self.session.add_all([cliente, producto])
        self.session.commit()
        factory = main.sessionmaker(bind=self.engine, autoflush=False, autocommit=False)

        with patch.object(main, "SessionLocal", factory):
            folios = main.crear_compras_simuladas(3)

        self.assertEqual(len(set(folios)), 3)
        pedidos = self.session.query(main.Pedido).filter(
            main.Pedido.folio.in_(folios)
        ).all()
        self.assertEqual(len(pedidos), 3)
        self.assertTrue(all(p.estado == "pendiente" for p in pedidos))
        self.assertTrue(all(p.notas.startswith(main.SIMULACION_PREFIX) for p in pedidos))
        self.session.refresh(producto)
        self.assertEqual(producto.stock_actual, Decimal("100.000"))

    def test_simulador_configura_tres_compras_por_ronda_en_railway(self):
        with patch.dict(main.os.environ, {"RAILWAY_PROJECT_ID": "test"}, clear=True):
            self.assertEqual(main.intervalo_simulacion(), 90)
            self.assertEqual(main.compras_por_ronda(), 3)

        with patch.dict(
            main.os.environ,
            {"SIMULACION_COMPRAS_POR_RONDA": "5"},
            clear=True,
        ):
            self.assertEqual(main.compras_por_ronda(), 5)

        with patch.dict(
            main.os.environ,
            {"SIMULACION_COMPRAS_POR_RONDA": "11"},
            clear=True,
        ):
            with self.assertRaises(RuntimeError):
                main.compras_por_ronda()

    def test_clientes_con_historial_no_se_eliminan(self):
        cliente = main.Cliente(
            nombre="Cliente historial",
            email="cliente@example.test",
            es_prueba=True,
        )
        self.session.add(cliente)
        self.session.flush()
        pedido = main.Pedido(
            folio="P-TEST-001",
            cliente_nombre=cliente.nombre,
            cliente_telefono="5550000000",
            cliente_email=cliente.email,
            subtotal=Decimal("10"),
            iva=Decimal("1.60"),
            total=Decimal("11.60"),
        )
        self.session.add(pedido)
        self.session.commit()

        with self.assertRaises(main.HTTPException) as error:
            main.api_eliminar_cliente(cliente.id, self.session, True)
        self.assertEqual(error.exception.status_code, 409)

    def test_crud_de_clientes_y_validacion_de_correo_unico(self):
        data = main.ClienteApiIn(
            nombre="Cliente de API",
            email="  Nuevo@Example.test ",
            telefono="5551234567",
        )
        creado = main.crear_cliente(data, self.session, self.admin)
        self.assertEqual(creado["email"], "nuevo@example.test")

        actualizacion = main.ClienteApiIn(
            nombre="Cliente actualizado",
            email="nuevo@example.test",
            telefono="5557654321",
        )
        actualizado = main.editar_cliente(creado["id"], actualizacion, self.session, self.admin)
        self.assertEqual(actualizado["nombre"], "Cliente actualizado")

        with self.assertRaises(main.HTTPException) as error:
            main.crear_cliente(actualizacion, self.session, self.admin)
        self.assertEqual(error.exception.status_code, 409)

        self.assertTrue(main.borrar_cliente(creado["id"], self.session, self.admin)["eliminado"])

    def test_importacion_csv_marca_pruebas_y_omite_duplicados(self):
        contenido = (
            "Nombre,Correo,Direccion,Telefono,RFC,CURP,Fecha_Nacimiento\n"
            "Ana Prueba,ana@example.test,Calle 1,5551234567,,,,\n"
            "Ana Duplicada,ANA@example.test,Calle 2,5557654321,,,,\n"
        ).encode("utf-8")
        archivo = UploadFile(filename="clientes.csv", file=BytesIO(contenido))

        resultado = asyncio.run(
            main.importar_clientes_csv(archivo, self.session, self.admin)
        )

        self.assertEqual(resultado["insertados"], 1)
        self.assertEqual(resultado["duplicados_omitidos"], 1)
        cliente = self.session.query(main.Cliente).filter_by(email="ana@example.test").one()
        self.assertTrue(cliente.es_prueba)


    def _venta(self, **kwargs):
        datos = {"items": [{"producto_id": self.producto.id, "cantidad": 1}], "metodo_pago": "efectivo", "efectivo_recibido": Decimal("100")}
        datos.update(kwargs)
        return main.crear_venta(main.VentaIn(**datos), self.session, self.admin)

    def test_totales_se_redondean_a_centavos_y_agrupan_productos_repetidos(self):
        self.producto.precio_venta = Decimal("0.10")
        self.session.commit()
        resultado = self._venta(
            items=[
                {"producto_id": self.producto.id, "cantidad": 1},
                {"producto_id": self.producto.id, "cantidad": 2},
            ],
            efectivo_recibido=Decimal("0.35"),
        )
        self.assertEqual(resultado["subtotal"], Decimal("0.30"))
        self.assertEqual(resultado["iva"], Decimal("0.05"))
        self.assertEqual(resultado["total"], Decimal("0.35"))
        self.assertEqual(resultado["cambio"], Decimal("0.00"))
        venta = self.session.get(main.Venta, resultado["id"])
        self.assertEqual(len(venta.detalles), 1)
        self.session.refresh(self.producto)
        self.assertEqual(self.producto.stock_actual, Decimal("7.000"))

    def test_productos_repetidos_no_superan_existencia(self):
        with self.assertRaises(main.HTTPException) as error:
            self._venta(items=[
                {"producto_id": self.producto.id, "cantidad": 6},
                {"producto_id": self.producto.id, "cantidad": 6},
            ], efectivo_recibido=Decimal("1000"))
        self.assertEqual(error.exception.status_code, 400)

    def test_pago_con_tarjeta_no_registra_efectivo_y_mixto_valida_montos(self):
        tarjeta = self._venta(metodo_pago="tarjeta", efectivo_recibido=Decimal("500"))
        self.assertEqual(tarjeta["efectivo_recibido"], Decimal("0.00"))
        self.assertEqual(tarjeta["cambio"], Decimal("0.00"))
        mixto = self._venta(metodo_pago="mixto", efectivo_recibido=Decimal("5"))
        self.assertEqual(mixto["cambio"], Decimal("0.00"))
        with self.assertRaises(main.HTTPException):
            self._venta(metodo_pago="mixto", efectivo_recibido=Decimal("11.60"))
        with self.assertRaises(main.HTTPException):
            self._venta(metodo_pago="efectivo", efectivo_recibido=Decimal("11.59"))
        # El descuento nunca supera el subtotal ni genera totales negativos.
        gratis = self._venta(descuento=Decimal("50"), efectivo_recibido=Decimal("0"))
        self.assertEqual(gratis["total"], Decimal("0.00"))

    def test_cajero_tiene_tope_de_descuento_manual(self):
        cajero = main.Usuario(nombre="Caja", email="caja@example.test", rol="cajero", password_hash="x", activo=True)
        self.session.add(cajero)
        self.session.commit()
        datos = {"items": [{"producto_id": self.producto.id, "cantidad": 1}], "metodo_pago": "efectivo", "efectivo_recibido": Decimal("100")}
        with self.assertRaises(main.HTTPException) as error:
            main.crear_venta(main.VentaIn(**datos, descuento=Decimal("50")), self.session, cajero)
        self.assertEqual(error.exception.status_code, 403)
        self.session.rollback()
        precio = main.precio_vigente(self.producto)
        permitido = main.dinero(precio * Decimal("0.10"))
        venta = main.crear_venta(main.VentaIn(**datos, descuento=permitido), self.session, cajero)
        self.assertEqual(venta["descuento"], permitido)

    def test_ticket_escapa_html_y_pdf_no_falla_por_tipo_de_respuesta(self):
        self.producto.nombre = '<img src=x onerror="alert(1)">'
        self.session.commit()
        venta = self._venta()
        respuesta = main.ticket(venta["id"], self.session, self.admin)
        cuerpo = respuesta.body.decode()
        self.assertNotIn("<img src=x", cuerpo)
        self.assertIn("&lt;img src=x", cuerpo)
        if main.HTML is None:
            with self.assertRaises(main.HTTPException) as error:
                main.ticket_pdf(venta["id"], self.session, self.admin)
            self.assertEqual(error.exception.status_code, 503)

    def test_fechas_se_devuelven_con_zona_utc(self):
        venta = self._venta()
        guardada = self.session.get(main.Venta, venta["id"])
        self.session.expire_all()
        guardada = self.session.get(main.Venta, venta["id"])
        self.assertIsNotNone(guardada.fecha.tzinfo)
        self.assertEqual(main.reporte_ventas(None, None, self.session, self.admin)["ventas"], 1)

    def test_login_normaliza_correo_y_rechaza_usuarios_inactivos(self):
        self.admin.password_hash = main.pwd_context.hash("Secreta123")
        cajero = main.Usuario(nombre="Cajero", email="cajero@example.test", rol="cajero", password_hash=main.pwd_context.hash("Secreta123"), activo=False)
        self.session.add(cajero)
        self.session.commit()

        class Formulario:
            def __init__(self, username, password):
                self.username, self.password = username, password

        with patch.dict(main.os.environ, {}, clear=True):
            sesion = main.login(Formulario("  API-Test@Example.TEST ", "Secreta123"), self.session)
            self.assertEqual(sesion["usuario"]["rol"], "admin")
            with self.assertRaises(main.HTTPException) as error:
                main.login(Formulario("cajero@example.test", "Secreta123"), self.session)
            self.assertEqual(error.exception.status_code, 403)

    def test_no_se_puede_quitar_el_ultimo_administrador(self):
        with self.assertRaises(main.HTTPException) as error:
            main.editar_usuario(self.admin.id, main.UsuarioUpdate(rol="cajero"), self.session, self.admin)
        self.assertEqual(error.exception.status_code, 400)
        otro = main.Usuario(nombre="Otro admin", email="otro@example.test", rol="admin", password_hash="x", activo=True)
        self.session.add(otro)
        self.session.commit()
        main.editar_usuario(otro.id, main.UsuarioUpdate(rol="cajero"), self.session, self.admin)
        with self.assertRaises(main.HTTPException) as error:
            main.desactivar_usuario(self.admin.id, self.session, self.admin)
        self.assertEqual(error.exception.status_code, 400)

    def test_validaciones_de_entrada(self):
        with self.assertRaises(ValueError):
            main.ProductoIn(codigo_barras="  ", nombre="X", precio_venta=Decimal("1"))
        with self.assertRaises(ValueError):
            main.ProductoIn(codigo_barras="A1", nombre="X", precio_venta=Decimal("1"), imagen_url="javascript:alert(1)")
        with self.assertRaises(ValueError):
            main.PedidoIn(cliente_nombre="Ana", cliente_telefono="5551234567", cliente_email="no-es-correo", entrega_tipo="recoger", items=[{"producto_id": 1, "cantidad": 1}])
        with self.assertRaises(ValueError):
            main.PedidoIn(cliente_nombre="Ana", cliente_telefono="5551234567", entrega_tipo="recoger", items=[{"producto_id": 1, "cantidad": 1000}])
        pedido = main.PedidoIn(cliente_nombre=" Ana ", cliente_telefono="5551234567", cliente_email="  ", entrega_tipo="recoger", items=[{"producto_id": 1, "cantidad": 2}])
        self.assertIsNone(pedido.cliente_email)
        self.assertEqual(pedido.cliente_nombre, "Ana")

    def test_importar_productos_rechaza_numeros_invalidos_sin_error_500(self):
        contenido = "codigo_barras,nombre,precio_venta\nX-1,Producto,abc\n".encode("utf-8")
        archivo = UploadFile(filename="productos.csv", file=BytesIO(contenido))
        with self.assertRaises(main.HTTPException) as error:
            asyncio.run(main.importar_productos(archivo, self.session, self.admin))
        self.assertEqual(error.exception.status_code, 400)
        contenido = "codigo_barras,nombre,precio_venta,stock_actual\nX-2,Producto,12.50,4\nTEST-001,Duplicado,1,1\n".encode("utf-8")
        archivo = UploadFile(filename="productos.csv", file=BytesIO(contenido))
        resultado = asyncio.run(main.importar_productos(archivo, self.session, self.admin))
        self.assertEqual(resultado["creados"], 1)

    def test_ajustes_se_guardan_y_aparecen_en_el_ticket(self):
        predeterminados = main.obtener_ajustes(self.session)
        self.assertEqual(predeterminados["nombre"], main.settings.tienda_nombre)

        main.guardar_ajustes(
            main.AjustesIn(
                nombre="Abarrotes La Esquina",
                direccion="Calle 5 #10",
                telefono="5550001111",
                rfc="",
                leyenda_ticket="Vuelva pronto",
            ),
            self.session,
            self.admin,
        )
        guardados = main.obtener_ajustes(self.session)
        self.assertEqual(guardados["nombre"], "Abarrotes La Esquina")

        main.crear_venta(
            main.VentaIn(items=[{"producto_id": self.producto.id, "cantidad": 1}], metodo_pago="tarjeta"),
            self.session,
            self.admin,
        )
        venta = self.session.query(main.Venta).first()
        ticket = main.html_ticket_venta(venta, guardados)
        self.assertIn("Abarrotes La Esquina", ticket)
        self.assertIn("Vuelva pronto", ticket)
        self.assertNotIn("RFC", ticket)

    def test_venta_con_descuento_calcula_iva_sobre_base(self):
        resultado = main.crear_venta(
            main.VentaIn(
                items=[{"producto_id": self.producto.id, "cantidad": 2}],
                descuento=Decimal("5.00"),
                metodo_pago="efectivo",
                efectivo_recibido=Decimal("20"),
            ),
            self.session,
            self.admin,
        )
        self.assertEqual(resultado["subtotal"], Decimal("20.00"))
        self.assertEqual(resultado["descuento"], Decimal("5.00"))
        self.assertEqual(resultado["iva"], Decimal("2.40"))
        self.assertEqual(resultado["total"], Decimal("17.40"))

    def test_auditoria_registra_y_filtra_acciones(self):
        main.crear_venta(
            main.VentaIn(items=[{"producto_id": self.producto.id, "cantidad": 1}], metodo_pago="tarjeta"),
            self.session,
            self.admin,
        )
        main.guardar_ajustes(
            main.AjustesIn(nombre="Mi Changarro"),
            self.session,
            self.admin,
        )
        todos = main.listar_auditoria("", 100, self.session, self.admin)
        self.assertEqual({registro["accion"] for registro in todos}, {"venta", "ajustes"})
        ventas = main.listar_auditoria("venta", 100, self.session, self.admin)
        self.assertEqual(len(ventas), 1)
        self.assertIn("Registró la venta", ventas[0]["detalle"])
        self.assertEqual(ventas[0]["usuario"], self.admin.nombre)

    def test_exportar_ventas_csv_incluye_folio_y_totales(self):
        main.crear_venta(
            main.VentaIn(
                items=[{"producto_id": self.producto.id, "cantidad": 2}],
                metodo_pago="efectivo",
                efectivo_recibido=Decimal("25"),
            ),
            self.session,
            self.admin,
        )
        venta = self.session.query(main.Venta).first()
        hoy = main.hoy_local()
        respuesta = main.exportar_ventas(hoy, hoy, self.session, self.admin)

        async def leer_streaming(streaming):
            return b"".join([parte async for parte in streaming.body_iterator])

        contenido = asyncio.run(leer_streaming(respuesta)).decode("utf-8-sig")
        self.assertIn(venta.folio, contenido)
        self.assertIn("23.20", contenido)
        with self.assertRaises(main.HTTPException) as error:
            main.exportar_ventas(hoy, hoy - main.timedelta(days=1), self.session, self.admin)
        self.assertEqual(error.exception.status_code, 400)

    def test_dashboard_incluye_utilidad_y_ticket_promedio(self):
        main.crear_venta(
            main.VentaIn(
                items=[{"producto_id": self.producto.id, "cantidad": 2}],
                metodo_pago="efectivo",
                efectivo_recibido=Decimal("25"),
            ),
            self.session,
            self.admin,
        )
        dashboard = main.reporte_dashboard(self.session, self.admin)
        # Venta neta 20.00 menos costo de compra 2 x 5.00 = utilidad 10.00.
        self.assertEqual(dashboard["hoy"]["utilidad"], Decimal("10.00"))
        self.assertEqual(dashboard["hoy"]["ticket_promedio"], Decimal("23.20"))
        self.assertEqual(dashboard["mes"]["utilidad"], Decimal("10.00"))

    def test_oferta_vigente_cambia_el_precio_de_venta(self):
        hoy = main.hoy_local()
        self.producto.precio_oferta = Decimal("8.00")
        self.producto.oferta_inicio = hoy
        self.producto.oferta_fin = hoy
        self.session.commit()
        self.assertEqual(main.precio_vigente(self.producto), Decimal("8.00"))

        resultado = main.crear_venta(
            main.VentaIn(items=[{"producto_id": self.producto.id, "cantidad": 1}], metodo_pago="tarjeta"),
            self.session,
            self.admin,
        )
        self.assertEqual(resultado["subtotal"], Decimal("8.00"))
        self.assertEqual(resultado["total"], Decimal("9.28"))

        # Fuera de vigencia vuelve el precio normal.
        self.producto.oferta_fin = hoy - main.timedelta(days=1)
        self.session.commit()
        self.assertEqual(main.precio_vigente(self.producto), Decimal("10.00"))

    def test_lealtad_gana_y_usa_puntos(self):
        cliente = main.Cliente(nombre="Cliente fiel", email="fiel@example.test", puntos=10)
        self.session.add(cliente)
        self.session.commit()

        resultado = main.crear_venta(
            main.VentaIn(
                items=[{"producto_id": self.producto.id, "cantidad": 2}],
                metodo_pago="efectivo",
                efectivo_recibido=Decimal("20"),
                cliente_id=cliente.id,
                puntos_usados=5,
            ),
            self.session,
            self.admin,
        )
        # Subtotal 20 − 5 puntos ($5) = base 15; IVA 2.40; total 17.40 (<$20: no gana puntos).
        self.assertEqual(resultado["descuento"], Decimal("5.00"))
        self.assertEqual(resultado["total"], Decimal("17.40"))
        self.assertEqual(resultado["puntos_usados"], 5)
        self.assertEqual(resultado["puntos_ganados"], 0)
        self.session.refresh(cliente)
        self.assertEqual(cliente.puntos, 5)

        with self.assertRaises(main.HTTPException) as error:
            main.crear_venta(
                main.VentaIn(
                    items=[{"producto_id": self.producto.id, "cantidad": 1}],
                    metodo_pago="tarjeta",
                    cliente_id=cliente.id,
                    puntos_usados=100,
                ),
                self.session,
                self.admin,
            )
        self.assertEqual(error.exception.status_code, 400)

        # La búsqueda ligera del POS encuentra al cliente con sus puntos.
        encontrados = main.buscar_clientes_pos("fiel", self.session, self.admin)
        self.assertEqual(encontrados[0]["puntos"], 5)

    def test_devolucion_parcial_regresa_stock_y_calcula_reembolso(self):
        venta = main.crear_venta(
            main.VentaIn(
                items=[{"producto_id": self.producto.id, "cantidad": 2}],
                metodo_pago="efectivo",
                efectivo_recibido=Decimal("25"),
            ),
            self.session,
            self.admin,
        )
        self.session.refresh(self.producto)
        self.assertEqual(self.producto.stock_actual, Decimal("8.000"))

        primera = main.devolver_venta(
            venta["id"],
            main.DevolucionIn(items=[{"producto_id": self.producto.id, "cantidad": 1}], motivo="Dañado"),
            self.session,
            self.admin,
        )
        # Reembolso proporcional con IVA: 10.00 × 1 × (23.20 / 20) = 11.60.
        self.assertEqual(primera["monto"], Decimal("11.60"))
        self.assertEqual(primera["estado_venta"], "completada")
        self.session.refresh(self.producto)
        self.assertEqual(self.producto.stock_actual, Decimal("9.000"))

        with self.assertRaises(main.HTTPException) as error:
            main.devolver_venta(
                venta["id"],
                main.DevolucionIn(items=[{"producto_id": self.producto.id, "cantidad": 2}], motivo="Exceso"),
                self.session,
                self.admin,
            )
        self.assertEqual(error.exception.status_code, 400)

        segunda = main.devolver_venta(
            venta["id"],
            main.DevolucionIn(items=[{"producto_id": self.producto.id, "cantidad": 1}], motivo="Cambio de opinión"),
            self.session,
            self.admin,
        )
        self.assertEqual(segunda["estado_venta"], "devuelta")
        detalle = main.detalle_venta(venta["id"], self.session, self.admin)
        self.assertEqual(len(detalle["devoluciones"]), 2)
        self.assertEqual(detalle["lineas"][0]["devuelto"], Decimal("2.000"))

    def test_orden_de_compra_recibe_mercancia_y_actualiza_costos(self):
        proveedor = main.crear_proveedor(
            main.ProveedorIn(nombre="Distribuidora Norte", telefono="5550009999"),
            self.session,
            self.admin,
        )
        orden = main.crear_orden_compra(
            main.OrdenCompraIn(
                proveedor_id=proveedor["id"],
                items=[{"producto_id": self.producto.id, "cantidad": 5, "costo_unitario": Decimal("6.50")}],
            ),
            self.session,
            self.admin,
        )
        self.assertEqual(orden["total"], Decimal("32.50"))
        self.assertEqual(orden["estado"], "pendiente")

        recibida = main.recibir_orden_compra(orden["id"], self.session, self.admin)
        self.assertEqual(recibida["estado"], "recibida")
        self.session.refresh(self.producto)
        self.assertEqual(self.producto.stock_actual, Decimal("15.000"))
        self.assertEqual(self.producto.precio_compra, Decimal("6.50"))

        with self.assertRaises(main.HTTPException) as error:
            main.cancelar_orden_compra(orden["id"], self.session, self.admin)
        self.assertEqual(error.exception.status_code, 409)

    def test_sugerencia_de_compra_lista_productos_bajo_minimo(self):
        self.producto.stock_actual = Decimal("1")
        self.producto.stock_minimo = Decimal("4")
        self.session.commit()
        sugerencias = main.sugerencia_orden_compra(self.session, self.admin)
        self.assertEqual(len(sugerencias), 1)
        self.assertEqual(sugerencias[0]["producto_id"], self.producto.id)
        self.assertEqual(sugerencias[0]["cantidad_sugerida"], Decimal("7"))

    def test_pedido_web_reserva_existencias(self):
        pedido = main.PedidoIn(
            cliente_nombre="Ana", cliente_telefono="5551234567", cliente_email="Ana@Example.test",
            entrega_tipo="recoger", items=[{"producto_id": self.producto.id, "cantidad": 3}],
        )
        resultado = main.crear_pedido(pedido, self.session)
        self.assertEqual(resultado["total"], Decimal("34.80"))
        self.session.refresh(self.producto)
        self.assertEqual(self.producto.stock_actual, Decimal("7.000"))
        self.assertEqual(self.session.query(main.Cliente).filter_by(email="ana@example.test").count(), 1)


if __name__ == "__main__":
    unittest.main()
