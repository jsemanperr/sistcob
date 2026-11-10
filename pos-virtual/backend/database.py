"""Módulo de conexión a SQLite para el POS Virtual.

Centraliza la creación de conexiones a la base de datos portable (por defecto
``data/pos.db``) y ofrece un context manager transaccional que confirma o
revierte los cambios y SIEMPRE cierra la conexión.
"""
from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from . import config


def get_db_path() -> Path:
    return config.db_path()


def get_connection() -> sqlite3.Connection:
    """Devuelve una conexión SQLite con filas tipo diccionario y FKs activas."""
    path = get_db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


@contextmanager
def conexion() -> Iterator[sqlite3.Connection]:
    """Context manager: commit si todo sale bien, rollback si hay error, y cierre."""
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_database() -> None:
    """Crea la base de datos y el esquema si aún no existen."""
    from .models import crear_tablas

    crear_tablas()
