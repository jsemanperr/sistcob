import asyncio
from decimal import Decimal
from io import BytesIO
import tempfile
import unittest
from pathlib import Path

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
