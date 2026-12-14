-- Billetes y monedas por venta: lo que dio el cliente y el cambio entregado (JSON { "500": 1, "20": 2 })
ALTER TABLE ventas ADD COLUMN den_recibido TEXT;
ALTER TABLE ventas ADD COLUMN den_cambio TEXT;
