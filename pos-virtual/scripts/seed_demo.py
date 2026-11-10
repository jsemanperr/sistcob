"""Crea las tablas y carga productos/clientes de demostración.

Uso (desde la carpeta pos-virtual):
    python scripts/seed_demo.py           # sólo si la tabla de productos está vacía
    python scripts/seed_demo.py --forzar  # inserta los que falten aunque ya haya datos
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.database import get_db_path  # noqa: E402
from backend.seed import sembrar  # noqa: E402

if __name__ == "__main__":
    n = sembrar(solo_si_vacia="--forzar" not in sys.argv)
    print(f"Base de datos: {get_db_path()}")
    print(f"Productos insertados: {n}")
