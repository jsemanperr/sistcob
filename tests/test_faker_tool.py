import unittest
import io
import sqlite3
from decimal import Decimal

from fastapi import HTTPException
from pydantic import ValidationError
from openpyxl import load_workbook

from app.faker_tool import SolicitudGeneracion, exportar, generar_registros


class FakerToolTests(unittest.TestCase):
    def test_generacion_reproducible_y_con_dominio_sintetico(self):
        tipos = ("clientes", "productos", "ventas", "empleados", "proveedores", "direcciones", "tarjetas", "usuarios")
        for tipo in tipos:
            for locale in ("es_MX", "en_US", "es_ES"):
                with self.subTest(tipo=tipo, locale=locale):
                    primera = generar_registros(tipo, 3, locale, 728)
                    segunda = generar_registros(tipo, 3, locale, 728)

                    self.assertEqual(primera, segunda)
                    self.assertEqual(len(primera), 3)
                    if tipo in {"clientes", "proveedores", "usuarios"}:
                        self.assertTrue(all(
                            str(fila.get("correo", "")).endswith("@example.test")
                            for fila in primera
                        ))

    def test_datos_de_tarjeta_son_marcadores_invalidos(self):
        registro = generar_registros("tarjetas", 1, "es_MX", 1)[0]

        self.assertTrue(str(registro["numero"]).startswith("TARJETA-PRUEBA-"))
        self.assertEqual(registro["cvv"], "NO-VALIDO")

    def test_ventas_y_salarios_quedan_en_rangos_plausibles(self):
        ventas = generar_registros("ventas", 100, "es_MX", 5)
        empleados = generar_registros("empleados", 100, "es_MX", 6)

        self.assertTrue(all(Decimal("50") <= Decimal(v["monto"]) <= Decimal("5000") for v in ventas))
        self.assertTrue(all(Decimal("8000") <= Decimal(e["salario"]) <= Decimal("60000") for e in empleados))

    def test_exportaciones_csv_excel_y_sql(self):
        filas = generar_registros("clientes", 2, "es_MX", 5)

        csv = exportar(filas, "clientes", "csv", 5)
        excel = exportar(filas, "clientes", "xlsx", 5)
        sql = exportar(filas, "clientes", "sql", 5)

        self.assertTrue(csv.body.startswith(b"\xef\xbb\xbf"))
        self.assertIn(b"@example.test", csv.body)
        self.assertTrue(excel.media_type.startswith("application/vnd.openxmlformats"))
        self.assertTrue(excel.body.startswith(b"PK"))
        self.assertIn(b"INSERT INTO faker_clientes", sql.body)
        self.assertIn(b"example.test", sql.body)
        workbook = load_workbook(io.BytesIO(excel.body), read_only=True)
        self.assertEqual(sum(1 for _ in workbook["clientes"].iter_rows()), 3)
        database = sqlite3.connect(":memory:")
        database.executescript(sql.body.decode("utf-8"))
        self.assertEqual(database.execute("SELECT COUNT(*) FROM faker_clientes").fetchone()[0], 2)
        database.close()
        workbook.close()

    def test_rechaza_locale_no_permitido_y_cantidad_fuera_de_rango(self):
        with self.assertRaises(HTTPException) as error:
            generar_registros("clientes", 1, "xx_XX", 1)
        self.assertIn("Locale no permitido", str(error.exception.detail))

        with self.assertRaises(ValidationError):
            SolicitudGeneracion(tipo="clientes", cantidad=10_001)


if __name__ == "__main__":
    unittest.main()
