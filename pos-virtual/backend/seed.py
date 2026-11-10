"""Datos de demostración para el POS Virtual (productos y clientes de ejemplo)."""
from __future__ import annotations

from decimal import Decimal

from .database import conexion
from .models import crear_tablas
from .pagos import a_centavos

PRODUCTOS = [
    ("Café americano", "Taza 12 oz", "38.00", 80, "7501000000011", "Bebidas"),
    ("Capuchino", "Taza 12 oz", "52.00", 60, "7501000000028", "Bebidas"),
    ("Té chai latte", "Taza 12 oz", "55.00", 40, "7501000000035", "Bebidas"),
    ("Jugo de naranja", "Natural 500 ml", "45.00", 30, "7501000000042", "Bebidas"),
    ("Agua mineral", "600 ml", "22.50", 120, "7501000000059", "Bebidas"),
    ("Croissant", "Mantequilla", "34.90", 25, "7501000000066", "Panadería"),
    ("Concha", "Vainilla o chocolate", "18.00", 40, "7501000000073", "Panadería"),
    ("Muffin de arándano", "Horneado del día", "39.90", 20, "7501000000080", "Panadería"),
    ("Sándwich de pavo", "Pan integral", "89.00", 15, "7501000000097", "Comida"),
    ("Ensalada César", "Con pollo", "115.00", 10, "7501000000103", "Comida"),
    ("Bagel con queso crema", "Natural", "59.00", 18, "7501000000110", "Comida"),
    ("Galletas de avena", "Paquete con 3", "29.99", 4, "7501000000127", "Snacks"),
    ("Barra de granola", "Miel y nuez", "24.50", 35, "7501000000134", "Snacks"),
    ("Café en grano 250 g", "Tueste medio, Chiapas", "189.00", 12, "7501000000141", "Abarrotes"),
]

CLIENTES = [
    ("Público en general", None, None),
    ("María López", "maria.lopez@example.com", "5512345678"),
    ("Carlos Ramírez", "carlos.ramirez@example.com", "5598765432"),
]


def sembrar(solo_si_vacia: bool = True) -> int:
    """Inserta los datos demo. Devuelve el número de productos insertados."""
    crear_tablas()
    with conexion() as conn:
        if solo_si_vacia and conn.execute("SELECT COUNT(*) FROM productos").fetchone()[0] > 0:
            return 0
        insertados = 0
        for nombre, desc, precio, stock, codigo, categoria in PRODUCTOS:
            cur = conn.execute(
                """INSERT OR IGNORE INTO productos
                   (nombre, descripcion, precio_centavos, stock, codigo_barras, categoria)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (nombre, desc, a_centavos(Decimal(precio)), stock, codigo, categoria),
            )
            insertados += cur.rowcount
        for nombre, correo, telefono in CLIENTES:
            conn.execute(
                "INSERT OR IGNORE INTO clientes (nombre, correo, telefono) VALUES (?, ?, ?)",
                (nombre, correo, telefono),
            )
    return insertados
