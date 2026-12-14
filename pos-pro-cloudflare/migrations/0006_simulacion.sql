-- Simulación de compras: ventas de prueba marcadas para poder borrarlas después.
ALTER TABLE ventas ADD COLUMN simulada INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_ventas_simulada ON ventas(simulada) WHERE simulada = 1;
-- El usuario "simulador" (desactivado, sin contraseña válida) se crea solo la primera vez que se simula una venta,
-- después de instalar la tienda.
