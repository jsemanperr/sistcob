CREATE TABLE IF NOT EXISTS productos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    precio REAL NOT NULL CHECK (precio >= 0),
    categoria TEXT NOT NULL,
    modificadores_disponibles TEXT NOT NULL DEFAULT '[]'
        CHECK (json_valid(modificadores_disponibles)),
    activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
    creado_en TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS ordenes (
    id TEXT PRIMARY KEY,
    fecha TEXT NOT NULL,
    enviado_en TEXT NOT NULL,
    subtotal REAL NOT NULL CHECK (subtotal >= 0),
    impuesto REAL NOT NULL CHECK (impuesto >= 0),
    total REAL NOT NULL CHECK (total >= 0),
    cliente_nombre TEXT NOT NULL,
    cliente_telefono TEXT NOT NULL,
    origen TEXT NOT NULL CHECK (
        origen IN ('Mostrador', 'Teléfono', 'DoorDash', 'Uber Eats')
    ),
    metodo_pago TEXT NOT NULL CHECK (
        metodo_pago IN ('Efectivo', 'Tarjeta', 'Transferencia', 'Plataforma')
    ),
    estado TEXT NOT NULL DEFAULT 'completado' CHECK (
        estado IN ('pendiente', 'completado', 'cancelado')
    ),
    codigo_recogida TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS detalle_orden (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    orden_id TEXT NOT NULL,
    producto_id INTEGER NOT NULL,
    nombre_producto TEXT NOT NULL,
    cantidad INTEGER NOT NULL CHECK (cantidad > 0),
    precio_unitario REAL NOT NULL CHECK (precio_unitario >= 0),
    subtotal REAL NOT NULL CHECK (subtotal >= 0),
    modificadores_seleccionados TEXT NOT NULL DEFAULT '[]'
        CHECK (json_valid(modificadores_seleccionados)),
    FOREIGN KEY (orden_id) REFERENCES ordenes(id),
    FOREIGN KEY (producto_id) REFERENCES productos(id)
);

CREATE INDEX IF NOT EXISTS idx_ordenes_fecha ON ordenes(fecha);
CREATE INDEX IF NOT EXISTS idx_detalle_orden_id ON detalle_orden(orden_id);

INSERT INTO productos (nombre, precio, categoria, modificadores_disponibles)
VALUES
    ('Hamburguesa Sencilla', 120.00, 'Hamburguesas',
     '["Sin jalapeños","Extra pepinillos","Sin cebolla","Término medio"]'),
    ('Doble Carne', 180.00, 'Hamburguesas',
     '["Sin jalapeños","Extra pepinillos","Sin cebolla","Término medio"]'),
    ('Chicken Sammy', 150.00, 'Hamburguesas',
     '["Sin jalapeños","Extra pepinillos","Sin cebolla","Salsa BBQ"]'),
    ('Alitas (6 piezas)', 135.00, 'Alitas',
     '["Mild","Salsa BBQ","Sin jalapeños"]'),
    ('Alitas (12 piezas)', 245.00, 'Alitas',
     '["Mild","Salsa BBQ","Sin jalapeños"]'),
    ('Papas Fritas', 50.00, 'Papas',
     '["Sin sal","Extra salsa BBQ"]'),
    ('Dirty Fries', 80.00, 'Papas',
     '["Sin jalapeños","Extra pepinillos","Salsa BBQ"]'),
    ('Coleslaw', 40.00, 'Ensaladas',
     '["Sin cebolla"]'),
    ('Refresco', 35.00, 'Bebidas',
     '[]'),
    ('Agua', 25.00, 'Bebidas',
     '[]');
