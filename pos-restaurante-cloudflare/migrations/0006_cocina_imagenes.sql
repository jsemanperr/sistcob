-- 3.0: flujo de cocina, tipo de servicio, notas, descuento, propina,
-- imágenes de producto y productos agotados.

ALTER TABLE ordenes ADD COLUMN tipo_servicio TEXT NOT NULL DEFAULT 'Para llevar';
ALTER TABLE ordenes ADD COLUMN mesa TEXT;
ALTER TABLE ordenes ADD COLUMN notas TEXT;
ALTER TABLE ordenes ADD COLUMN descuento REAL NOT NULL DEFAULT 0;
ALTER TABLE ordenes ADD COLUMN motivo_descuento TEXT;
ALTER TABLE ordenes ADD COLUMN propina REAL NOT NULL DEFAULT 0;
-- Las órdenes que ya existían se dan por entregadas.
ALTER TABLE ordenes ADD COLUMN estado_cocina TEXT NOT NULL DEFAULT 'entregada';
ALTER TABLE ordenes ADD COLUMN cocina_inicio TEXT;
ALTER TABLE ordenes ADD COLUMN lista_en TEXT;
ALTER TABLE ordenes ADD COLUMN entregada_en TEXT;

CREATE INDEX IF NOT EXISTS idx_ordenes_cocina ON ordenes(estado_cocina, fecha);

ALTER TABLE productos ADD COLUMN imagen TEXT;
ALTER TABLE productos ADD COLUMN agotado INTEGER NOT NULL DEFAULT 0;
ALTER TABLE productos ADD COLUMN descripcion TEXT;

-- Fotos subidas desde el panel (WebP o JPEG en base64, ya reducidas en el navegador).
CREATE TABLE IF NOT EXISTS fotos_producto (
    producto_id INTEGER PRIMARY KEY,
    mime TEXT NOT NULL,
    datos TEXT NOT NULL,
    version TEXT NOT NULL,
    FOREIGN KEY (producto_id) REFERENCES productos(id)
);

-- Descripciones de los productos del menú base.
UPDATE productos SET descripcion = 'Carne de res a la parrilla, queso americano, lechuga, jitomate y cebolla.' WHERE nombre = 'Hamburguesa Sencilla' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Dos carnes de res, doble queso cheddar y salsa de la casa.' WHERE nombre = 'Doble Carne' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Pechuga de pollo crujiente, pepinillos y mayonesa de chipotle.' WHERE nombre = 'Chicken Sammy' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Res, cheddar fundido, pepinillos, cebolla y cátsup.' WHERE nombre = 'Classic Cheeseburger' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Res, tocino crujiente, aros de cebolla y salsa BBQ ahumada.' WHERE nombre = 'Bacon BBQ Burger' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Res, champiñones salteados y queso suizo.' WHERE nombre = 'Mushroom Swiss Burger' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Hamburguesa de lenteja y quinoa con aguacate.' WHERE nombre = 'Veggie Burger' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Res, queso crema, jalapeños empanizados y tocino.' WHERE nombre = 'Jalapeño Popper Burger' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Bañadas en tu salsa favorita, con apio y aderezo.' WHERE nombre = 'Alitas (6 piezas)' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Bañadas en tu salsa favorita, con apio y aderezo.' WHERE nombre = 'Alitas (12 piezas)' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Para compartir: dos salsas, apio, zanahoria y aderezo.' WHERE nombre = 'Alitas (24 piezas)' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Pechuga sin hueso empanizada y bañada en salsa.' WHERE nombre = 'Boneless Wings (8 piezas)' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Tiras de pollo empanizadas con miel mostaza.' WHERE nombre = 'Chicken Tenders (5 piezas)' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Tortilla de harina con pollo, lechuga, jitomate y ranch.' WHERE nombre = 'Chicken Wrap' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Papas a la francesa, doradas y crujientes.' WHERE nombre = 'Papas Fritas' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Papas con queso, tocino, jalapeño y crema.' WHERE nombre = 'Dirty Fries' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Gajos de papa sazonados con especias de la casa.' WHERE nombre = 'Papas Gajo' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Aros empanizados con dip de chipotle.' WHERE nombre = 'Aros de Cebolla' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Bañadas en cheddar con tocino crujiente.' WHERE nombre = 'Papas con Queso y Tocino' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Col y zanahoria con aderezo cremoso.' WHERE nombre = 'Coleslaw' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Lechuga romana, crutones, parmesano y aderezo César.' WHERE nombre = 'Ensalada César' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Mezcla de lechugas, jitomate, pepino y vinagreta.' WHERE nombre = 'Ensalada de la Casa' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Lata de 355 ml, varios sabores.' WHERE nombre = 'Refresco' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Agua natural embotellada de 600 ml.' WHERE nombre = 'Agua' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Recién hecha, natural o mineral.' WHERE nombre = 'Limonada Natural' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Espesa, con crema batida y cereza.' WHERE nombre = 'Malteada de Vainilla' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Espesa, con crema batida y jarabe de chocolate.' WHERE nombre = 'Malteada de Chocolate' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Té negro frío, endulzado al gusto.' WHERE nombre = 'Té Helado' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Brownie tibio con helado de vainilla.' WHERE nombre = 'Brownie con Helado' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Rebanada de pay de queso horneado.' WHERE nombre = 'Pay de Queso' AND descripcion IS NULL;
UPDATE productos SET descripcion = 'Estilo Nueva York con salsa de fresa.' WHERE nombre = 'Cheesecake de Fresa' AND descripcion IS NULL;
