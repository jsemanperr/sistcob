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
            fecha=main.date.today(),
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


if __name__ == "__main__":
    unittest.main()
