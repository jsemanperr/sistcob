-- Agrega correo y dirección (opcionales) al historial de clientes y a las
-- órdenes, para tener un perfil de cliente más completo. Son columnas
-- nulas: no rompen datos existentes ni vuelven obligatorios estos campos.

ALTER TABLE ordenes ADD COLUMN cliente_correo TEXT;
ALTER TABLE ordenes ADD COLUMN cliente_direccion TEXT;

ALTER TABLE clientes ADD COLUMN correo TEXT;
ALTER TABLE clientes ADD COLUMN direccion TEXT;

CREATE INDEX IF NOT EXISTS idx_clientes_correo ON clientes(correo);
