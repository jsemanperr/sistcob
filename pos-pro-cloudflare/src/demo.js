// Catálogo de ejemplo para arrancar (abarrotes / minisúper en México).
function ean(base12) {
  let s = 0;
  for (let i = 0; i < 12; i++) s += Number(base12[i]) * (i % 2 ? 3 : 1);
  return base12 + ((10 - (s % 10)) % 10);
}

export function datosDemo() {
  const categorias = [
    { nombre: 'Abarrotes', emoji: '🥫', color: '#b45309' },
    { nombre: 'Bebidas', emoji: '🥤', color: '#2563eb' },
    { nombre: 'Lácteos', emoji: '🥛', color: '#0891b2' },
    { nombre: 'Frutas y verduras', emoji: '🍎', color: '#16a34a' },
    { nombre: 'Salchichonería', emoji: '🥓', color: '#dc2626' },
    { nombre: 'Panadería', emoji: '🥖', color: '#ca8a04' },
    { nombre: 'Botanas y dulces', emoji: '🍫', color: '#9333ea' },
    { nombre: 'Limpieza', emoji: '🧼', color: '#0d9488' },
    { nombre: 'Higiene personal', emoji: '🧴', color: '#db2777' },
    { nombre: 'Mascotas', emoji: '🐶', color: '#78716c' },
    { nombre: 'Servicios', emoji: '📱', color: '#475569' },
  ];
  const proveedores = [
    { nombre: 'Distribuidora del Centro', contacto: 'Ventas', telefono: '5550000001' },
    { nombre: 'Lácteos del Valle', contacto: 'Pedidos', telefono: '5550000002' },
    { nombre: 'Central de Abasto - Bodega 14', contacto: 'Mostrador', telefono: '5550000003' },
    { nombre: 'Embotelladora Regional', contacto: 'Preventa', telefono: '5550000004' },
  ];
  // [nombre, categoría, proveedor, unidad, precio, costo, stock, min, max, emoji, extra]
  const filas = [
    ['Refresco de cola 600 ml', 'Bebidas', 'Embotelladora Regional', 'pz', 20, 14.5, 96, 24, 144, '🥤', { fav: 1, may: [18.5, 12] }],
    ['Refresco de cola 2 L', 'Bebidas', 'Embotelladora Regional', 'pz', 42, 31, 48, 12, 72, '🥤', { fav: 1 }],
    ['Agua natural 1 L', 'Bebidas', 'Embotelladora Regional', 'pz', 14, 8.5, 60, 24, 120, '💧', { fav: 1, may: [12, 12] }],
    ['Agua natural garrafón 20 L (relleno)', 'Bebidas', 'Embotelladora Regional', 'pz', 38, 22, 20, 5, 40, '🫙', {}],
    ['Jugo de naranja 1 L', 'Bebidas', 'Distribuidora del Centro', 'pz', 32, 22, 24, 6, 36, '🧃', {}],
    ['Bebida energética 473 ml', 'Bebidas', 'Distribuidora del Centro', 'pz', 35, 24, 30, 6, 48, '⚡', {}],
    ['Cerveza clara lata 355 ml', 'Bebidas', 'Embotelladora Regional', 'pz', 22, 15, 120, 24, 240, '🍺', { may: [20, 12] }],
    ['Café soluble 100 g', 'Abarrotes', 'Distribuidora del Centro', 'pz', 68, 49, 18, 6, 30, '☕', {}],
    ['Arroz 1 kg', 'Abarrotes', 'Distribuidora del Centro', 'pz', 32, 23, 40, 10, 60, '🍚', { fav: 1 }],
    ['Frijol negro 1 kg', 'Abarrotes', 'Distribuidora del Centro', 'pz', 38, 28, 36, 10, 60, '🫘', {}],
    ['Aceite vegetal 1 L', 'Abarrotes', 'Distribuidora del Centro', 'pz', 45, 34, 30, 8, 48, '🫒', {}],
    ['Azúcar estándar 1 kg', 'Abarrotes', 'Distribuidora del Centro', 'pz', 34, 26, 40, 10, 60, '🧂', {}],
    ['Harina de maíz 1 kg', 'Abarrotes', 'Distribuidora del Centro', 'pz', 25, 18, 30, 10, 50, '🌽', {}],
    ['Atún en agua 140 g', 'Abarrotes', 'Distribuidora del Centro', 'pz', 24, 16.5, 48, 12, 72, '🐟', { may: [21, 6] }],
    ['Sopa de pasta 200 g', 'Abarrotes', 'Distribuidora del Centro', 'pz', 11, 7, 80, 20, 120, '🍝', {}],
    ['Sopa instantánea vaso', 'Abarrotes', 'Distribuidora del Centro', 'pz', 18, 11.5, 60, 12, 96, '🍜', { fav: 1 }],
    ['Chiles en vinagre 220 g', 'Abarrotes', 'Distribuidora del Centro', 'pz', 22, 15, 24, 6, 36, '🌶️', {}],
    ['Mayonesa 390 g', 'Abarrotes', 'Distribuidora del Centro', 'pz', 52, 38, 18, 6, 30, '🥚', {}],
    ['Huevo blanco 18 pz', 'Abarrotes', 'Central de Abasto - Bodega 14', 'pz', 62, 48, 30, 8, 40, '🥚', { fav: 1 }],
    ['Huevo a granel', 'Abarrotes', 'Central de Abasto - Bodega 14', 'kg', 46, 36, 25, 5, 40, '🥚', { plu: '00010' }],
    ['Leche entera 1 L', 'Lácteos', 'Lácteos del Valle', 'pz', 29, 22.5, 60, 24, 96, '🥛', { fav: 1, may: [27, 12] }],
    ['Leche deslactosada 1 L', 'Lácteos', 'Lácteos del Valle', 'pz', 31, 24, 48, 12, 72, '🥛', {}],
    ['Yogurt bebible 250 g', 'Lácteos', 'Lácteos del Valle', 'pz', 14, 9.5, 40, 12, 60, '🍓', {}],
    ['Queso panela a granel', 'Lácteos', 'Lácteos del Valle', 'kg', 160, 118, 8, 2, 12, '🧀', { plu: '00020' }],
    ['Queso Oaxaca a granel', 'Lácteos', 'Lácteos del Valle', 'kg', 180, 132, 6, 2, 10, '🧀', { plu: '00021' }],
    ['Crema ácida 450 ml', 'Lácteos', 'Lácteos del Valle', 'pz', 42, 31, 20, 6, 30, '🥣', {}],
    ['Mantequilla 90 g', 'Lácteos', 'Lácteos del Valle', 'pz', 26, 18.5, 20, 6, 30, '🧈', {}],
    ['Jamón de pavo a granel', 'Salchichonería', 'Lácteos del Valle', 'kg', 150, 105, 10, 2, 15, '🥓', { plu: '00030', fav: 1 }],
    ['Salchicha de pavo a granel', 'Salchichonería', 'Lácteos del Valle', 'kg', 98, 70, 10, 2, 15, '🌭', { plu: '00031' }],
    ['Chorizo a granel', 'Salchichonería', 'Lácteos del Valle', 'kg', 140, 98, 5, 1, 8, '🍖', { plu: '00032' }],
    ['Tortilla de maíz', 'Panadería', 'Central de Abasto - Bodega 14', 'kg', 24, 16, 40, 10, 60, '🫓', { plu: '00040', fav: 1, iva: 0 }],
    ['Pan blanco de caja 680 g', 'Panadería', 'Distribuidora del Centro', 'pz', 52, 39, 20, 6, 30, '🍞', {}],
    ['Bolillo', 'Panadería', 'Central de Abasto - Bodega 14', 'pz', 3.5, 1.8, 100, 30, 200, '🥖', { fav: 1, iva: 0 }],
    ['Pan dulce (concha)', 'Panadería', 'Central de Abasto - Bodega 14', 'pz', 12, 6, 40, 10, 60, '🍩', {}],
    ['Jitomate saladet', 'Frutas y verduras', 'Central de Abasto - Bodega 14', 'kg', 28, 18, 30, 8, 50, '🍅', { plu: '00101', fav: 1, iva: 0 }],
    ['Cebolla blanca', 'Frutas y verduras', 'Central de Abasto - Bodega 14', 'kg', 26, 16, 25, 8, 40, '🧅', { plu: '00102', iva: 0 }],
    ['Papa blanca', 'Frutas y verduras', 'Central de Abasto - Bodega 14', 'kg', 32, 21, 30, 8, 50, '🥔', { plu: '00103', iva: 0 }],
    ['Plátano tabasco', 'Frutas y verduras', 'Central de Abasto - Bodega 14', 'kg', 24, 14, 25, 8, 40, '🍌', { plu: '00104', fav: 1, iva: 0 }],
    ['Limón sin semilla', 'Frutas y verduras', 'Central de Abasto - Bodega 14', 'kg', 38, 25, 20, 5, 30, '🍋', { plu: '00105', iva: 0 }],
    ['Aguacate hass', 'Frutas y verduras', 'Central de Abasto - Bodega 14', 'kg', 75, 52, 15, 5, 25, '🥑', { plu: '00106', iva: 0 }],
    ['Manzana roja', 'Frutas y verduras', 'Central de Abasto - Bodega 14', 'kg', 48, 32, 20, 5, 30, '🍎', { plu: '00107', iva: 0 }],
    ['Chile serrano', 'Frutas y verduras', 'Central de Abasto - Bodega 14', 'kg', 40, 26, 8, 2, 12, '🌶️', { plu: '00108', iva: 0 }],
    ['Papas fritas sal 45 g', 'Botanas y dulces', 'Distribuidora del Centro', 'pz', 19, 13, 60, 12, 96, '🥔', { fav: 1 }],
    ['Galletas de chocolate 4 pz', 'Botanas y dulces', 'Distribuidora del Centro', 'pz', 17, 11.5, 48, 12, 72, '🍪', {}],
    ['Chocolate de leche 40 g', 'Botanas y dulces', 'Distribuidora del Centro', 'pz', 16, 10.5, 50, 12, 72, '🍫', {}],
    ['Cacahuates japoneses 100 g', 'Botanas y dulces', 'Distribuidora del Centro', 'pz', 18, 11, 36, 10, 60, '🥜', {}],
    ['Chicles menta 10 pz', 'Botanas y dulces', 'Distribuidora del Centro', 'pz', 12, 7.5, 40, 10, 60, '🍬', {}],
    ['Detergente en polvo 1 kg', 'Limpieza', 'Distribuidora del Centro', 'pz', 48, 35, 20, 6, 30, '🧺', {}],
    ['Jabón para trastes 750 ml', 'Limpieza', 'Distribuidora del Centro', 'pz', 39, 27, 20, 6, 30, '🧽', {}],
    ['Cloro 1 L', 'Limpieza', 'Distribuidora del Centro', 'pz', 22, 14, 24, 6, 36, '🧴', {}],
    ['Papel higiénico 4 rollos', 'Limpieza', 'Distribuidora del Centro', 'paq', 38, 27, 30, 8, 48, '🧻', { fav: 1 }],
    ['Servilletas 250 pz', 'Limpieza', 'Distribuidora del Centro', 'paq', 29, 19, 20, 6, 30, '🧻', {}],
    ['Jabón de tocador 150 g', 'Higiene personal', 'Distribuidora del Centro', 'pz', 21, 14, 30, 8, 48, '🧼', {}],
    ['Shampoo 400 ml', 'Higiene personal', 'Distribuidora del Centro', 'pz', 65, 46, 15, 4, 24, '🧴', {}],
    ['Pasta dental 100 ml', 'Higiene personal', 'Distribuidora del Centro', 'pz', 39, 27, 20, 6, 30, '🪥', {}],
    ['Desodorante 150 ml', 'Higiene personal', 'Distribuidora del Centro', 'pz', 72, 51, 12, 4, 20, '🧴', {}],
    ['Pañales etapa 3 40 pz', 'Higiene personal', 'Distribuidora del Centro', 'paq', 249, 195, 8, 2, 12, '👶', {}],
    ['Croquetas perro adulto 2 kg', 'Mascotas', 'Distribuidora del Centro', 'pz', 119, 86, 10, 3, 15, '🐶', {}],
    ['Alimento gato 1.5 kg', 'Mascotas', 'Distribuidora del Centro', 'pz', 109, 78, 8, 2, 12, '🐱', {}],
    ['Croquetas a granel', 'Mascotas', 'Distribuidora del Centro', 'kg', 48, 33, 20, 5, 30, '🦴', { plu: '00200' }],
    ['Hielo 5 kg', 'Bebidas', 'Embotelladora Regional', 'pz', 35, 18, 15, 5, 25, '🧊', {}],
    ['Recarga tiempo aire $50', 'Servicios', null, 'pz', 50, 47.5, 0, 0, 0, '📱', { inv: false, iva: 0 }],
    ['Recarga tiempo aire $100', 'Servicios', null, 'pz', 100, 95, 0, 0, 0, '📱', { inv: false, iva: 0 }],
    ['Bolsa reutilizable', 'Abarrotes', 'Distribuidora del Centro', 'pz', 10, 5, 50, 10, 100, '🛍️', {}],
  ];
  let n = 1;
  const productos = filas.map(([nombre, categoria, proveedor, unidad, precio, costo, stock, min, max, emoji, x]) => ({
    nombre, categoria, proveedor, unidad, precio, costo, stock, stock_min: min, stock_max: max, emoji,
    codigo: ean(`750${String(1000000 + n++ * 37).padStart(9, '0')}`),
    plu: x.plu, favorito: !!x.fav, iva: x.iva ?? (['Frutas y verduras'].includes(categoria) ? 0 : 0.16),
    precio_mayoreo: x.may?.[0], cantidad_mayoreo: x.may?.[1], inventariable: x.inv !== false,
  }));
  const clientes = [
    { nombre: 'Público en general frecuente', telefono: '5500000001', email: null, limite_credito: 0, puntos: 0 },
    { nombre: 'Doña Lupita (fiado)', telefono: '5500000002', email: null, limite_credito: 1500, puntos: 35 },
    { nombre: 'Taquería El Güero', telefono: '5500000003', email: null, limite_credito: 5000, puntos: 120 },
  ];
  const promociones = [
    { nombre: '3x2 en sopa instantánea', tipo: 'nxm', lleva: 3, paga: 2, alcance: 'producto', producto: 'Sopa instantánea vaso' },
    { nombre: '10% en limpieza', tipo: 'porcentaje', valor: 10, alcance: 'categoria', categoria: 'Limpieza' },
  ];
  return { categorias, proveedores, productos, clientes, promociones };
}
