"""API de generación y exportación de datos sintéticos para pruebas."""

import csv
import io
import random
import re
import secrets
import unicodedata
from datetime import date, timedelta
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from faker import Faker
from openpyxl import Workbook
from pydantic import BaseModel, Field


TipoDato = Literal[
    "clientes",
    "productos",
    "ventas",
    "empleados",
    "proveedores",
    "direcciones",
    "tarjetas",
    "usuarios",
]
Formato = Literal["json", "csv", "xlsx", "sql"]
LOCALES = ("es_MX", "en_US", "es_ES")
router = APIRouter(tags=["Generador Faker"])


class SolicitudGeneracion(BaseModel):
    tipo: TipoDato
    cantidad: int = Field(ge=1, le=10_000)
    locale: str = "es_MX"
    formato: Formato = "json"
    semilla: int | None = Field(default=None, ge=0, le=9_007_199_254_740_991)


def tipos_disponibles() -> list[dict[str, object]]:
    return [
        {"id": "clientes", "nombre": "Clientes", "campos": ["nombre", "correo", "telefono", "direccion", "rfc", "curp", "fecha_nacimiento"]},
        {"id": "productos", "nombre": "Productos", "campos": ["nombre", "descripcion", "precio", "stock", "codigo_barras", "categoria"]},
        {"id": "ventas", "nombre": "Ventas", "campos": ["cliente", "producto", "cantidad", "monto", "fecha", "metodo_pago"]},
        {"id": "empleados", "nombre": "Empleados", "campos": ["nombre", "puesto", "salario", "fecha_ingreso", "rfc"]},
        {"id": "proveedores", "nombre": "Proveedores", "campos": ["empresa", "contacto", "telefono", "correo", "direccion"]},
        {"id": "direcciones", "nombre": "Direcciones", "campos": ["calle", "numero", "colonia", "ciudad", "estado", "codigo_postal"]},
        {"id": "tarjetas", "nombre": "Tarjetas de prueba", "campos": ["numero", "titular", "expiracion", "cvv"]},
        {"id": "usuarios", "nombre": "Usuarios", "campos": ["username", "password", "correo", "fecha_registro"]},
    ]


def identificadores_mx(aleatorio: random.Random, nacimiento: date) -> tuple[str, str]:
    letras = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    alfanumericos = letras + "0123456789"
    rfc = "".join(aleatorio.choices(letras, k=4)) + nacimiento.strftime("%y%m%d")
    rfc += "".join(aleatorio.choices(alfanumericos, k=3))
    curp = "".join(aleatorio.choices(letras, k=4)) + nacimiento.strftime("%y%m%d")
    curp += aleatorio.choice("HM") + aleatorio.choice(
        ("AS", "BC", "BS", "CC", "CL", "CM", "CS", "CH", "DF", "DG", "GT", "GR", "HG", "JC", "MC", "MN", "MS", "NT", "NL", "OC", "PL", "QT", "QR", "SP", "SL", "SR", "TC", "TS", "TL", "VZ", "YN", "ZS")
    )
    curp += "".join(aleatorio.choices(letras, k=3))
    curp += aleatorio.choice("0123456789") + aleatorio.choice(alfanumericos)
    return rfc, curp


def correo_desde_nombre(nombre: str, aleatorio: random.Random) -> str:
    base = unicodedata.normalize("NFKD", nombre).encode("ascii", "ignore").decode("ascii")
    base = re.sub(r"[^a-zA-Z0-9]", "", base).lower()
    base = base or "usuario"
    return f"{base[:20]}{aleatorio.randint(10, 99)}@gmail.com"


def generar_registros(tipo: TipoDato, cantidad: int, locale: str, semilla: int) -> list[dict[str, object]]:
    if locale not in LOCALES:
        raise HTTPException(422, f"Locale no permitido. Opciones: {', '.join(LOCALES)}")

    fake = Faker(locale)
    fake.seed_instance(semilla)
    aleatorio = random.Random(semilla)
    hoy = date.today()
    metodos_pago = ("efectivo", "tarjeta", "transferencia")
    categorias = ("Abarrotes", "Bebidas", "Limpieza", "Cuidado personal", "Mascotas")

    registros: list[dict[str, object]] = []
    for indice in range(cantidad):
        if tipo == "clientes":
            nacimiento = fake.date_of_birth(minimum_age=18, maximum_age=90)
            rfc, curp = identificadores_mx(aleatorio, nacimiento)
            nombre = fake.name()
            registros.append({
                "nombre": nombre,
                "correo": correo_desde_nombre(nombre, aleatorio),
                "telefono": fake.phone_number()[:30],
                "direccion": fake.address().replace("\n", ", ")[:300],
                "rfc": rfc,
                "curp": curp,
                "fecha_nacimiento": nacimiento.isoformat(),
            })
        elif tipo == "productos":
            registros.append({
                "nombre": fake.catch_phrase(),
                "descripcion": fake.sentence(),
                "precio": str(Decimal(aleatorio.randint(100, 500_000)) / 100),
                "stock": aleatorio.randint(0, 500),
                "codigo_barras": fake.ean13(),
                "categoria": aleatorio.choice(categorias),
            })
        elif tipo == "ventas":
            registros.append({
                "cliente": fake.name(),
                "producto": fake.word(),
                "cantidad": aleatorio.randint(1, 8),
                "monto": str(Decimal(aleatorio.randint(5_000, 500_000)) / 100),
                "fecha": (hoy - timedelta(days=aleatorio.randint(0, 182))).isoformat(),
                "metodo_pago": aleatorio.choice(metodos_pago),
            })
        elif tipo == "empleados":
            nacimiento = fake.date_of_birth(minimum_age=18, maximum_age=90)
            rfc, _ = identificadores_mx(aleatorio, nacimiento)
            registros.append({
                "nombre": fake.name(),
                "puesto": fake.job(),
                "salario": str(Decimal(aleatorio.randint(800_000, 6_000_000)) / 100),
                "fecha_ingreso": fake.date_between(start_date="-10y", end_date="today").isoformat(),
                "rfc": rfc,
            })
        elif tipo == "proveedores":
            contacto = fake.name()
            registros.append({
                "empresa": fake.company(),
                "contacto": contacto,
                "telefono": fake.phone_number()[:30],
                "correo": correo_desde_nombre(contacto, aleatorio),
                "direccion": fake.address().replace("\n", ", ")[:300],
            })
        elif tipo == "direcciones":
            registros.append({
                "calle": fake.street_name(),
                "numero": fake.building_number(),
                "colonia": fake.street_name(),
                "ciudad": fake.city(),
                "estado": fake.state(),
                "codigo_postal": fake.postcode(),
            })
        elif tipo == "tarjetas":
            # Marcadores deliberadamente inválidos; nunca generan credenciales de pago.
            registros.append({
                "numero": f"TARJETA-PRUEBA-{indice + 1:08d}",
                "titular": fake.name(),
                "expiracion": (hoy + timedelta(days=aleatorio.randint(30, 1_800))).strftime("%m/%Y"),
                "cvv": "NO-VALIDO",
            })
        else:
            nombre_usuario = fake.name()
            username = correo_desde_nombre(nombre_usuario, aleatorio).split("@", 1)[0]
            registros.append({
                "username": username,
                "password": fake.password(length=16, special_chars=False),
                "correo": f"{username}@gmail.com",
                "fecha_registro": fake.date_time_between(start_date="-3y", end_date="now").isoformat(),
            })

    return registros


def exportar(registros: list[dict[str, object]], tipo: TipoDato, formato: Formato, semilla: int) -> Response:
    nombre_archivo = f"{tipo}_{semilla}"
    if formato == "csv":
        salida = io.StringIO(newline="")
        escritor = csv.DictWriter(salida, fieldnames=list(registros[0]) if registros else [])
        escritor.writeheader()
        escritor.writerows(registros)
        contenido = ("\ufeff" + salida.getvalue()).encode("utf-8")
        return Response(
            contenido,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{nombre_archivo}.csv"'},
        )

    if formato == "xlsx":
        libro = Workbook(write_only=True)
        hoja = libro.create_sheet(tipo)
        campos = list(registros[0]) if registros else []
        hoja.append(campos)
        for registro in registros:
            hoja.append([registro.get(campo) for campo in campos])
        salida_binaria = io.BytesIO()
        libro.save(salida_binaria)
        return Response(
            salida_binaria.getvalue(),
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{nombre_archivo}.xlsx"'},
        )

    if formato == "sql":
        tabla = f"faker_{tipo}"
        campos = list(registros[0]) if registros else []
        declaraciones = []
        columnas = ", ".join(f'"{campo}" TEXT' for campo in campos)
        declaraciones.append(f"CREATE TABLE IF NOT EXISTS {tabla} ({columnas});")
        for registro in registros:
            valores = []
            for campo in campos:
                valor = registro.get(campo)
                if valor is None:
                    valores.append("NULL")
                elif isinstance(valor, (int, float)) and not isinstance(valor, bool):
                    valores.append(str(valor))
                else:
                    valores.append("'" + str(valor).replace("'", "''") + "'")
            lista_columnas = ", ".join(f'"{campo}"' for campo in campos)
            declaraciones.append(f"INSERT INTO {tabla} ({lista_columnas}) VALUES ({', '.join(valores)});")
        contenido = ("\n".join(declaraciones) + "\n").encode("utf-8")
        return Response(
            contenido,
            media_type="application/sql; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{nombre_archivo}.sql"'},
        )

    raise HTTPException(400, "Formato de exportación no válido")


@router.get("/api/faker/tipos")
@router.get("/tipos")
def listar_tipos():
    return {"tipos": tipos_disponibles(), "locales": list(LOCALES)}


@router.post("/api/faker/generar")
@router.post("/generar")
def generar(solicitud: SolicitudGeneracion):
    semilla = solicitud.semilla if solicitud.semilla is not None else secrets.randbelow(2**53)
    registros = generar_registros(
        solicitud.tipo,
        solicitud.cantidad,
        solicitud.locale,
        semilla,
    )
    if solicitud.formato == "json":
        return {
            "tipo": solicitud.tipo,
            "cantidad": len(registros),
            "locale": solicitud.locale,
            "semilla": semilla,
            "registros": registros,
        }
    return exportar(registros, solicitud.tipo, solicitud.formato, semilla)