-- Conteo por billetes y monedas al abrir caja y en entradas/salidas
ALTER TABLE turnos ADD COLUMN denominaciones_apertura TEXT;
ALTER TABLE movimientos_caja ADD COLUMN denominaciones TEXT;

-- Telegram: chats vinculados a un usuario del POS
CREATE TABLE IF NOT EXISTS telegram_chats (
  chat_id TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nombre TEXT,
  alertas INTEGER NOT NULL DEFAULT 1,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tg_usuario ON telegram_chats(usuario_id);

-- Códigos de un solo uso para vincular un chat (válidos 10 minutos)
CREATE TABLE IF NOT EXISTS telegram_codigos (
  codigo TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  expira INTEGER NOT NULL
);

-- Cotizaciones: carrito guardado con folio, vigencia y conversión a venta
CREATE TABLE IF NOT EXISTS cotizaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fecha TEXT NOT NULL DEFAULT (datetime('now')),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  cliente_id INTEGER REFERENCES clientes(id),
  cliente_nombre TEXT,
  datos TEXT NOT NULL,
  total REAL NOT NULL DEFAULT 0,
  vigencia TEXT,
  notas TEXT,
  estado TEXT NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta','vendida','cancelada')),
  venta_id INTEGER REFERENCES ventas(id)
);
CREATE INDEX IF NOT EXISTS idx_cotizaciones_fecha ON cotizaciones(fecha);
