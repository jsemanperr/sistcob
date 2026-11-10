"""Modelo SQLite del sistema POS Virtual.

Define las tablas necesarias para manejar productos, clientes, ventas, detalle
de ventas y transacciones. Todos los importes se guardan como ENTEROS en
centavos para evitar errores de redondeo de punto flotante.
"""
from __future__ import annotations

from .database import conexion, get_db_path

ESQUEMA = """
CREATE TABLE IF NOT EXISTS productos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    descripcion TEXT,
    precio_centavos INTEGER NOT NULL CHECK (precio_centavos >= 0),
    stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
    codigo_barras TEXT UNIQUE,
    categoria TEXT,
    activo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS clientes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    correo TEXT UNIQUE,
    direccion TEXT,
    telefono TEXT,
    rfc TEXT,
    fecha_registro TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS ventas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cliente_id INTEGER,
    subtotal_centavos INTEGER NOT NULL,
    iva_centavos INTEGER NOT NULL,
    total_centavos INTEGER NOT NULL,
    metodo_pago TEXT NOT NULL,
    recibido_centavos INTEGER,
    cambio_centavos INTEGER NOT NULL DEFAULT 0,
    referencia_pago TEXT,
    fecha TIMESTAMP DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (cliente_id) REFERENCES clientes(id)
);

CREATE TABLE IF NOT EXISTS detalle_venta (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    venta_id INTEGER NOT NULL,
    producto_id INTEGER NOT NULL,
    nombre_producto TEXT NOT NULL,
    cantidad INTEGER NOT NULL CHECK (cantidad > 0),
    precio_unitario_centavos INTEGER NOT NULL,
    subtotal_centavos INTEGER NOT NULL,
    FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE CASCADE,
    FOREIGN KEY (producto_id) REFERENCES productos(id)
);

CREATE TABLE IF NOT EXISTS transacciones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    venta_id INTEGER,
    metodo TEXT NOT NULL,
    monto_centavos INTEGER NOT NULL,
    estado TEXT NOT NULL,
    detalle TEXT,
    fecha TIMESTAMP DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (venta_id) REFERENCES ventas(id)
);

CREATE INDEX IF NOT EXISTS idx_ventas_fecha ON ventas(fecha);
CREATE INDEX IF NOT EXISTS idx_detalle_venta ON detalle_venta(venta_id);
CREATE INDEX IF NOT EXISTS idx_productos_nombre ON productos(nombre);
"""


def crear_tablas() -> None:
    """Crea el esquema de la base de datos en la ruta configurada."""
    with conexion() as conn:
        conn.executescript(ESQUEMA)


if __name__ == "__main__":
    crear_tablas()
    print(f"Tablas creadas en: {get_db_path()}")
