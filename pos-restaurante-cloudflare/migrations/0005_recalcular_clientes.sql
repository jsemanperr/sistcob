-- Antes, cancelar una orden no descontaba el pedido ni el gasto del cliente.
-- Esta migración recalcula el historial de cada cliente a partir de sus
-- órdenes no canceladas y agrega índices para los filtros más usados.

UPDATE clientes
SET pedidos_total = (
        SELECT COUNT(*) FROM ordenes o
        WHERE o.cliente_telefono = clientes.telefono AND o.estado != 'cancelado'
    ),
    gastado_total = (
        SELECT ROUND(COALESCE(SUM(o.total), 0), 2) FROM ordenes o
        WHERE o.cliente_telefono = clientes.telefono AND o.estado != 'cancelado'
    );

CREATE INDEX IF NOT EXISTS idx_ordenes_estado_fecha ON ordenes(estado, fecha);
CREATE INDEX IF NOT EXISTS idx_ordenes_cliente_telefono ON ordenes(cliente_telefono);
CREATE INDEX IF NOT EXISTS idx_clientes_ultima_compra ON clientes(ultima_compra);
