"""Importa perfiles de prueba desde un CSV a la base configurada del POS."""

import argparse
import csv
import sys
from datetime import date, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.main import Cliente, crear_engine, settings


COLUMNAS_REQUERIDAS = {
    "Nombre",
    "Correo",
    "Direccion",
    "Telefono",
    "RFC",
    "CURP",
    "Fecha_Nacimiento",
}
LONGITUDES_MAXIMAS = {
    "Direccion": 300,
    "Telefono": 30,
    "RFC": 13,
    "CURP": 18,
}


def leer_fecha(valor: str, numero_fila: int) -> date | None:
    valor = valor.strip()
    if not valor:
        return None

    for formato in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(valor, formato).date()
        except ValueError:
            continue

    raise ValueError(
        f"Fecha_Nacimiento inválida en la fila {numero_fila}: {valor!r}"
    )


def texto_opcional(fila: dict[str, str | None], columna: str) -> str | None:
    valor = (fila.get(columna) or "").strip()
    return valor or None


def importar_clientes(archivo_csv: Path, url_base_datos: str) -> None:
    engine = crear_engine(url_base_datos)
    fabrica_sesiones = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    insertados = 0
    duplicados = 0
    procesados = 0

    try:
        Cliente.__table__.create(engine, checkfirst=True)

        with archivo_csv.open("r", encoding="utf-8-sig", newline="") as archivo:
            lector = csv.DictReader(archivo)
            columnas = set(lector.fieldnames or [])
            faltantes = COLUMNAS_REQUERIDAS - columnas
            if faltantes:
                raise ValueError(
                    "Faltan columnas requeridas en el CSV: "
                    + ", ".join(sorted(faltantes))
                )

            with fabrica_sesiones.begin() as sesion:
                correos_existentes = {
                    correo.strip().lower()
                    for correo in sesion.scalars(select(Cliente.email))
                    if correo
                }

                for numero_fila, fila in enumerate(lector, start=2):
                    procesados += 1
                    nombre = texto_opcional(fila, "Nombre")
                    correo = texto_opcional(fila, "Correo")

                    if not nombre or not correo:
                        raise ValueError(
                            f"Nombre y Correo son obligatorios en la fila {numero_fila}"
                        )
                    if len(nombre) > 180 or len(correo) > 180:
                        raise ValueError(
                            f"Nombre o Correo excede el límite permitido "
                            f"en la fila {numero_fila}"
                        )
                    for columna, limite in LONGITUDES_MAXIMAS.items():
                        valor = texto_opcional(fila, columna)
                        if valor and len(valor) > limite:
                            raise ValueError(
                                f"{columna} excede {limite} caracteres "
                                f"en la fila {numero_fila}"
                            )

                    correo = correo.lower()
                    if correo in correos_existentes:
                        duplicados += 1
                    else:
                        sesion.add(
                            Cliente(
                                nombre=nombre,
                                email=correo,
                                direccion=texto_opcional(fila, "Direccion"),
                                telefono=texto_opcional(fila, "Telefono"),
                                rfc=texto_opcional(fila, "RFC"),
                                curp=texto_opcional(fila, "CURP"),
                                fecha_nacimiento=leer_fecha(
                                    fila.get("Fecha_Nacimiento") or "", numero_fila
                                ),
                                es_prueba=True,
                            )
                        )
                        correos_existentes.add(correo)
                        insertados += 1

                        if insertados % 1000 == 0:
                            sesion.flush()

                    if procesados % 1000 == 0:
                        print(
                            f"Procesados: {procesados:,} | "
                            f"insertados: {insertados:,} | "
                            f"correos duplicados: {duplicados:,}"
                        )

                if procesados % 1000:
                    print(
                        f"Procesados: {procesados:,} | "
                        f"insertados: {insertados:,} | "
                        f"correos duplicados: {duplicados:,}"
                    )
                sesion.flush()

        print(
            f"Importación completada. Insertados: {insertados:,}; "
            f"duplicados omitidos: {duplicados:,}."
        )
    finally:
        engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Importa perfiles falsos al POS usando el esquema de clientes."
    )
    parser.add_argument(
        "csv",
        type=Path,
        help="Ruta al archivo datos_personales.csv",
    )
    parser.add_argument(
        "--database-url",
        default=settings.database_url,
        help="URL SQLAlchemy; por defecto usa DATABASE_URL/.env del POS.",
    )
    argumentos = parser.parse_args()
    importar_clientes(argumentos.csv, argumentos.database_url)


if __name__ == "__main__":
    main()
