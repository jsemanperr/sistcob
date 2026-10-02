"""Genera perfiles Faker de prueba sin usar correos de dominios reales."""

import argparse
import csv
import re
import sys
from pathlib import Path

from faker import Faker


ENCABEZADOS = (
    "Nombre",
    "Correo",
    "Direccion",
    "Telefono",
    "RFC",
    "CURP",
    "Fecha_Nacimiento",
)


def generar(cantidad: int, archivo_csv: Path, archivo_correos: Path) -> None:
    fake = Faker("es_MX")
    correos_usados: set[str] = set()
    archivo_csv.parent.mkdir(parents=True, exist_ok=True)
    archivo_correos.parent.mkdir(parents=True, exist_ok=True)

    with (
        archivo_correos.open("w", encoding="utf-8", newline="\n") as salida_correos,
        archivo_csv.open("w", encoding="utf-8", newline="") as salida_csv,
    ):
        escritor_csv = csv.writer(salida_csv)
        escritor_csv.writerow(ENCABEZADOS)

        for indice in range(1, cantidad + 1):
            nombre = fake.name()
            correo_faker = fake.email()
            usuario = correo_faker.split("@", maxsplit=1)[0].lower()
            usuario = re.sub(r"[^a-z0-9._-]", "", usuario).strip("._-") or "cliente"
            correo = f"{usuario[:45]}.{indice:05d}@example.test"
            if correo in correos_usados:
                raise RuntimeError(f"Correo sintético repetido en el registro {indice}")
            correos_usados.add(correo)

            direccion = fake.address().replace("\n", ", ").strip()
            telefono = fake.phone_number()
            rfc = fake.rfc()
            curp = fake.curp()
            fecha_nacimiento = fake.date_of_birth(minimum_age=18, maximum_age=90)

            salida_correos.write(correo + "\n")
            escritor_csv.writerow(
                [
                    nombre,
                    correo,
                    direccion,
                    telefono,
                    rfc,
                    curp,
                    fecha_nacimiento.isoformat(),
                ]
            )

            if indice % 1000 == 0:
                print(f"Generados {indice:,} perfiles ficticios...")

    print(f"Perfiles CSV: {archivo_csv} ({cantidad:,} registros)")
    print(f"Lista de correos de prueba: {archivo_correos} ({cantidad:,} registros)")
    print("Todos los correos usan el dominio no entregable example.test.")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Genera datos Faker en español mexicano con correos .test."
    )
    parser.add_argument("--cantidad", type=int, default=10_000)
    parser.add_argument("--csv", type=Path, default=Path("datos_personales.csv"))
    parser.add_argument("--correos", type=Path, default=Path("correos_falsos.txt"))
    argumentos = parser.parse_args()
    if argumentos.cantidad <= 0:
        parser.error("--cantidad debe ser mayor a cero.")
    generar(argumentos.cantidad, argumentos.csv, argumentos.correos)


if __name__ == "__main__":
    main()
