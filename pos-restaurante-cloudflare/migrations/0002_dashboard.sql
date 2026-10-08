-- Agrega soporte de panel de administración: clientes con historial de compras
-- y cancelación de órdenes. No modifica el esquema existente de productos/ordenes.

CREATE TABLE IF NOT EXISTS clientes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    telefono TEXT NOT NULL UNIQUE,
    primera_compra TEXT NOT NULL,
    ultima_compra TEXT NOT NULL,
    pedidos_total INTEGER NOT NULL DEFAULT 0 CHECK (pedidos_total >= 0),
    gastado_total REAL NOT NULL DEFAULT 0 CHECK (gastado_total >= 0)
);

CREATE INDEX IF NOT EXISTS idx_clientes_telefono ON clientes(telefono);
CREATE INDEX IF NOT EXISTS idx_clientes_nombre ON clientes(nombre);

-- Reconstruye el historial de clientes a partir de las órdenes ya guardadas,
-- para que las instalaciones existentes no pierdan sus datos al migrar.
INSERT INTO clientes (nombre, telefono, primera_compra, ultima_compra, pedidos_total, gastado_total)
SELECT
    cliente_nombre,
    cliente_telefono,
    MIN(fecha),
    MAX(fecha),
    COUNT(*),
    SUM(total)
FROM ordenes
WHERE estado != 'cancelado'
GROUP BY cliente_telefono
ON CONFLICT(telefono) DO NOTHING;
