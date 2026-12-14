-- Órdenes de prueba creadas por la simulación de compras (se pueden borrar todas juntas).
ALTER TABLE ordenes ADD COLUMN simulada INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_ordenes_simulada ON ordenes(simulada) WHERE simulada = 1;
