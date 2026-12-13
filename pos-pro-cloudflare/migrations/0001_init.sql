-- POS Pro: esquema inicial (Cloudflare D1 / SQLite)
CREATE TABLE IF NOT EXISTS config (clave TEXT PRIMARY KEY, valor TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  usuario TEXT NOT NULL UNIQUE COLLATE NOCASE,
  rol TEXT NOT NULL CHECK (rol IN ('admin','gerente','cajero')),
  pass_hash TEXT NOT NULL,
  pin_hash TEXT,
  activo INTEGER NOT NULL DEFAULT 1,
  version_token INTEGER NOT NULL DEFAULT 1,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS login_intentos (
  clave TEXT PRIMARY KEY,
  fallos INTEGER NOT NULL DEFAULT 0,
  primer_fallo INTEGER NOT NULL,
  bloqueado_hasta INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS categorias (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL UNIQUE COLLATE NOCASE,
  color TEXT NOT NULL DEFAULT '#2563eb',
  emoji TEXT NOT NULL DEFAULT '🛒',
  orden INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS proveedores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  contacto TEXT, telefono TEXT, email TEXT, rfc TEXT, notas TEXT,
  activo INTEGER NOT NULL DEFAULT 1,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS productos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT UNIQUE COLLATE NOCASE,
  codigo TEXT UNIQUE,
  plu TEXT UNIQUE,
  nombre TEXT NOT NULL,
  descripcion TEXT,
  categoria_id INTEGER REFERENCES categorias(id) ON DELETE SET NULL,
  proveedor_id INTEGER REFERENCES proveedores(id) ON DELETE SET NULL,
  unidad TEXT NOT NULL DEFAULT 'pz' CHECK (unidad IN ('pz','kg','g','l','m','caja','paq')),
  precio REAL NOT NULL CHECK (precio >= 0),
  costo REAL NOT NULL DEFAULT 0 CHECK (costo >= 0),
  precio_mayoreo REAL,
  cantidad_mayoreo REAL,
  iva REAL NOT NULL DEFAULT 0.16,
  inventariable INTEGER NOT NULL DEFAULT 1,
  stock REAL NOT NULL DEFAULT 0,
  stock_min REAL NOT NULL DEFAULT 0,
  stock_max REAL NOT NULL DEFAULT 0,
  emoji TEXT,
  favorito INTEGER NOT NULL DEFAULT 0,
  activo INTEGER NOT NULL DEFAULT 1,
  creado TEXT NOT NULL DEFAULT (datetime('now')),
  actualizado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_productos_nombre ON productos(nombre);
CREATE INDEX IF NOT EXISTS idx_productos_categoria ON productos(categoria_id);

CREATE TABLE IF NOT EXISTS clientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  telefono TEXT UNIQUE,
  email TEXT, rfc TEXT, direccion TEXT, notas TEXT,
  puntos REAL NOT NULL DEFAULT 0,
  limite_credito REAL NOT NULL DEFAULT 0,
  saldo REAL NOT NULL DEFAULT 0,
  activo INTEGER NOT NULL DEFAULT 1,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS promociones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('porcentaje','nxm')),
  valor REAL NOT NULL DEFAULT 0,
  lleva INTEGER, paga INTEGER,
  alcance TEXT NOT NULL CHECK (alcance IN ('producto','categoria','todo')),
  producto_id INTEGER REFERENCES productos(id) ON DELETE CASCADE,
  categoria_id INTEGER REFERENCES categorias(id) ON DELETE CASCADE,
  inicio TEXT, fin TEXT,
  activa INTEGER NOT NULL DEFAULT 1,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS turnos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  caja TEXT NOT NULL DEFAULT 'Caja 1',
  abierto TEXT NOT NULL DEFAULT (datetime('now')),
  fondo REAL NOT NULL DEFAULT 0,
  cerrado TEXT,
  cerrado_por INTEGER REFERENCES usuarios(id),
  esperado REAL, contado REAL, diferencia REAL,
  denominaciones TEXT, notas TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_turno_abierto ON turnos(caja) WHERE cerrado IS NULL;

CREATE TABLE IF NOT EXISTS movimientos_caja (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  turno_id INTEGER NOT NULL REFERENCES turnos(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('entrada','salida')),
  monto REAL NOT NULL CHECK (monto > 0),
  motivo TEXT NOT NULL,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  fecha TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ventas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,
  fecha TEXT NOT NULL DEFAULT (datetime('now')),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  turno_id INTEGER REFERENCES turnos(id),
  cliente_id INTEGER REFERENCES clientes(id),
  articulos REAL NOT NULL DEFAULT 0,
  subtotal REAL NOT NULL,
  descuento REAL NOT NULL DEFAULT 0,
  impuestos REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL,
  costo_total REAL NOT NULL DEFAULT 0,
  pagado REAL NOT NULL DEFAULT 0,
  cambio REAL NOT NULL DEFAULT 0,
  puntos_ganados REAL NOT NULL DEFAULT 0,
  puntos_usados REAL NOT NULL DEFAULT 0,
  estado TEXT NOT NULL DEFAULT 'pagada' CHECK (estado IN ('pagada','cancelada','devolucion_parcial','devuelta')),
  cancelada_por INTEGER REFERENCES usuarios(id),
  motivo_cancelacion TEXT,
  notas TEXT,
  offline INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ventas_fecha ON ventas(fecha);
CREATE INDEX IF NOT EXISTS idx_ventas_turno ON ventas(turno_id);
CREATE INDEX IF NOT EXISTS idx_ventas_cliente ON ventas(cliente_id);

CREATE TABLE IF NOT EXISTS venta_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  venta_id INTEGER NOT NULL REFERENCES ventas(id) ON DELETE CASCADE,
  producto_id INTEGER REFERENCES productos(id),
  nombre TEXT NOT NULL,
  codigo TEXT,
  unidad TEXT NOT NULL,
  cantidad REAL NOT NULL,
  precio REAL NOT NULL,
  precio_lista REAL NOT NULL,
  descuento REAL NOT NULL DEFAULT 0,
  promocion TEXT,
  iva REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL,
  costo REAL NOT NULL DEFAULT 0,
  devuelto REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_items_venta ON venta_items(venta_id);
CREATE INDEX IF NOT EXISTS idx_items_producto ON venta_items(producto_id);

CREATE TABLE IF NOT EXISTS pagos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  venta_id INTEGER NOT NULL REFERENCES ventas(id) ON DELETE CASCADE,
  metodo TEXT NOT NULL CHECK (metodo IN ('efectivo','tarjeta','transferencia','vales','credito','puntos')),
  monto REAL NOT NULL,
  referencia TEXT
);
CREATE INDEX IF NOT EXISTS idx_pagos_venta ON pagos(venta_id);

CREATE TABLE IF NOT EXISTS devoluciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  venta_id INTEGER NOT NULL REFERENCES ventas(id),
  fecha TEXT NOT NULL DEFAULT (datetime('now')),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  turno_id INTEGER REFERENCES turnos(id),
  motivo TEXT NOT NULL,
  metodo TEXT NOT NULL,
  total REAL NOT NULL,
  detalle TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS abonos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id),
  monto REAL NOT NULL CHECK (monto > 0),
  metodo TEXT NOT NULL,
  turno_id INTEGER REFERENCES turnos(id),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  fecha TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS compras (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proveedor_id INTEGER REFERENCES proveedores(id),
  factura TEXT,
  fecha TEXT NOT NULL DEFAULT (datetime('now')),
  total REAL NOT NULL,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  notas TEXT,
  detalle TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kardex (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  producto_id INTEGER NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,
  cantidad REAL NOT NULL,
  stock_final REAL,
  costo REAL,
  referencia TEXT,
  usuario_id INTEGER REFERENCES usuarios(id),
  fecha TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_kardex_producto ON kardex(producto_id, id);

CREATE TABLE IF NOT EXISTS en_espera (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  etiqueta TEXT NOT NULL,
  datos TEXT NOT NULL,
  fecha TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS auditoria (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fecha TEXT NOT NULL DEFAULT (datetime('now')),
  usuario_id INTEGER,
  accion TEXT NOT NULL,
  detalle TEXT,
  ip TEXT
);
CREATE INDEX IF NOT EXISTS idx_auditoria_fecha ON auditoria(fecha);
