"""Configuración del POS Virtual leída desde variables de entorno / archivo .env."""
from __future__ import annotations

import os
from decimal import Decimal, InvalidOperation
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _bool(valor: str | None, defecto: bool = False) -> bool:
    if valor is None:
        return defecto
    return valor.strip().lower() in {"1", "true", "yes", "si", "sí", "on"}


def _tasa_iva(valor: str | None) -> Decimal:
    """Acepta la tasa como fracción (0.16) o como porcentaje (16)."""
    try:
        tasa = Decimal(str(valor).strip()) if valor not in (None, "") else Decimal("0.16")
    except InvalidOperation:
        tasa = Decimal("0.16")
    if tasa > 1:
        tasa = tasa / 100
    if tasa < 0 or tasa > 1:
        tasa = Decimal("0.16")
    return tasa


def _ruta_db(url: str | None) -> Path:
    """Convierte ``sqlite:///ruta/al/archivo.db`` (o una ruta simple) en Path absoluto."""
    if not url:
        return BASE_DIR / "data" / "pos.db"
    ruta = url
    for prefijo in ("sqlite:///", "sqlite://"):
        if ruta.startswith(prefijo):
            ruta = ruta[len(prefijo):]
            break
    path = Path(ruta)
    if not path.is_absolute():
        path = BASE_DIR / path
    return path.resolve()


APP_NAME: str = os.getenv("APP_NAME", "POS Virtual").strip() or "POS Virtual"
DEBUG: bool = _bool(os.getenv("DEBUG"), False)
IVA: Decimal = _tasa_iva(os.getenv("IVA"))
MONEDA: str = os.getenv("MONEDA", "MXN").strip() or "MXN"


def db_path() -> Path:
    """Ruta de la base de datos (se evalúa en cada llamada para permitir pruebas)."""
    return _ruta_db(os.getenv("DATABASE_URL"))
