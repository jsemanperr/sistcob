// scripts/generar_datos_demo.mjs
//
// Genera órdenes y clientes de ejemplo con @faker-js/faker (nombres, teléfonos,
// correos y direcciones realistas) para poblar el entorno LOCAL de desarrollo
// y poder demostrar/probar el panel de administración con datos abundantes.
//
// IMPORTANTE: este script solo debe ejecutarse contra la base LOCAL
// (wrangler d1 execute --local). No se usa contra producción porque
// insertaría ventas falsas en los reportes reales del restaurante.
//
// Uso:
//   node scripts/generar_datos_demo.mjs > scripts/.demo_seed.sql
//   npx wrangler d1 execute pos-restaurante-db --local --file=scripts/.demo_seed.sql

import { faker } from "@faker-js/faker";

const NUM_CLIENTES = 40;
const DIAS_HISTORIAL = 21;
const ORDENES_POR_DIA_MIN = 2;
const ORDENES_POR_DIA_MAX = 7;

const ORIGENES = ["Mostrador", "Mostrador", "Teléfono", "DoorDash", "Uber Eats"];
const METODOS_PAGO = ["Efectivo", "Tarjeta", "Tarjeta", "Transferencia", "Plataforma"];
const IVA_RATE = 0.16;

// Productos del menú (coincide con migrations/0001_init.sql + 0003_mas_productos.sql).
// Se usan nombre/precio/modificadores reales para que el detalle de cada orden
// sea consistente con el catálogo vigente.
const PRODUCTOS = [
  { id: 1, nombre: "Hamburguesa Sencilla", precio: 120, mods: ["Sin jalapeños", "Extra pepinillos", "Sin cebolla", "Término medio"] },
  { id: 2, nombre: "Doble Carne", precio: 180, mods: ["Sin jalapeños", "Extra pepinillos", "Sin cebolla", "Término medio"] },
  { id: 3, nombre: "Chicken Sammy", precio: 150, mods: ["Sin jalapeños", "Extra pepinillos", "Sin cebolla", "Salsa BBQ"] },
  { id: 4, nombre: "Alitas (6 piezas)", precio: 135, mods: ["Mild", "Salsa BBQ", "Sin jalapeños"] },
  { id: 5, nombre: "Alitas (12 piezas)", precio: 245, mods: ["Mild", "Salsa BBQ", "Sin jalapeños"] },
  { id: 6, nombre: "Papas Fritas", precio: 50, mods: ["Sin sal", "Extra salsa BBQ"] },
  { id: 7, nombre: "Dirty Fries", precio: 80, mods: ["Sin jalapeños", "Extra pepinillos", "Salsa BBQ"] },
  { id: 8, nombre: "Coleslaw", precio: 40, mods: ["Sin cebolla"] },
  { id: 9, nombre: "Refresco", precio: 35, mods: [] },
  { id: 10, nombre: "Agua", precio: 25, mods: [] },
  { id: 11, nombre: "Classic Cheeseburger", precio: 140, mods: ["Sin jalapeños", "Extra pepinillos", "Sin cebolla", "Término medio", "Extra queso"] },
  { id: 12, nombre: "Bacon BBQ Burger", precio: 195, mods: ["Sin jalapeños", "Extra tocino", "Sin cebolla", "Término medio", "Salsa BBQ"] },
  { id: 13, nombre: "Mushroom Swiss Burger", precio: 185, mods: ["Extra champiñones", "Sin cebolla", "Término medio"] },
  { id: 14, nombre: "Veggie Burger", precio: 150, mods: ["Sin jalapeños", "Sin cebolla", "Extra aguacate"] },
  { id: 15, nombre: "Jalapeño Popper Burger", precio: 190, mods: ["Extra jalapeños", "Extra queso crema", "Término medio"] },
  { id: 16, nombre: "Alitas (24 piezas)", precio: 420, mods: ["Mild", "Salsa BBQ", "Sin jalapeños", "Extra ranch"] },
  { id: 17, nombre: "Boneless Wings (8 piezas)", precio: 145, mods: ["Mild", "Salsa BBQ", "Extra ranch"] },
  { id: 18, nombre: "Chicken Tenders (5 piezas)", precio: 130, mods: ["Salsa BBQ", "Extra ranch", "Salsa búfalo"] },
  { id: 19, nombre: "Chicken Wrap", precio: 125, mods: ["Sin jalapeños", "Extra aderezo", "Sin cebolla"] },
  { id: 20, nombre: "Papas Gajo", precio: 65, mods: ["Sin sal", "Extra salsa BBQ", "Extra queso"] },
  { id: 21, nombre: "Aros de Cebolla", precio: 70, mods: ["Extra salsa BBQ", "Extra ranch"] },
  { id: 22, nombre: "Papas con Queso y Tocino", precio: 95, mods: ["Extra tocino", "Extra queso"] },
  { id: 23, nombre: "Ensalada César", precio: 110, mods: ["Sin crotones", "Pollo extra", "Aderezo aparte"] },
  { id: 24, nombre: "Ensalada de la Casa", precio: 95, mods: ["Sin cebolla", "Aderezo aparte"] },
  { id: 25, nombre: "Limonada Natural", precio: 45, mods: ["Sin azúcar", "Mineral"] },
  { id: 26, nombre: "Malteada de Vainilla", precio: 75, mods: ["Extra crema batida"] },
  { id: 27, nombre: "Malteada de Chocolate", precio: 75, mods: ["Extra crema batida"] },
  { id: 28, nombre: "Té Helado", precio: 40, mods: ["Sin azúcar"] },
  { id: 29, nombre: "Brownie con Helado", precio: 85, mods: ["Extra chocolate", "Sin nuez"] },
  { id: 30, nombre: "Pay de Queso", precio: 70, mods: ["Topping de fresa", "Topping de zarzamora"] },
  { id: 31, nombre: "Cheesecake de Fresa", precio: 75, mods: [] },
];

faker.seed(2026); // resultados reproducibles entre corridas

function sqlQuote(value) {
  if (value === null || value === undefined) return "NULL";
  return `'${String(value).replace(/'/g, "''")}'`;
}

function telefonoMx() {
  // Formato 10 dígitos estilo celular mexicano, ej. 5512345678
  return faker.string.numeric({ length: 10, allowLeadingZeros: false });
}

// 1) Genera el padrón de clientes falsos (nombre, teléfono único, correo, dirección)
const clientes = [];
const telefonosUsados = new Set();
while (clientes.length < NUM_CLIENTES) {
  const nombre = faker.person.fullName();
  const telefono = telefonoMx();
  if (telefonosUsados.has(telefono)) continue;
  telefonosUsados.add(telefono);
  clientes.push({
    nombre,
    telefono,
    correo: faker.internet.email({ firstName: nombre.split(" ")[0] }).toLowerCase(),
    direccion: `${faker.location.streetAddress()}, ${faker.location.city()}, ${faker.location.state()}`,
  });
}

// 2) Genera órdenes distribuidas en los últimos N días, cada una con 1-4 productos.
const statements = [];
const resumenClientes = new Map(); // telefono -> {nombre, correo, direccion, primera, ultima, pedidos, gastado}

for (let diasAtras = DIAS_HISTORIAL - 1; diasAtras >= 0; diasAtras--) {
  const ordenesHoy = faker.number.int({ min: ORDENES_POR_DIA_MIN, max: ORDENES_POR_DIA_MAX });
  for (let i = 0; i < ordenesHoy; i++) {
    const cliente = faker.helpers.arrayElement(clientes);
    const fecha = faker.date.recent({ days: diasAtras + 1, refDate: new Date(Date.now() - diasAtras * 86_400_000) });
    fecha.setHours(faker.number.int({ min: 11, max: 22 }), faker.number.int({ min: 0, max: 59 }), faker.number.int({ min: 0, max: 59 }));
    const fechaIso = fecha.toISOString();
    const id = faker.string.uuid();
    const codigo = id.slice(0, 6).toUpperCase();
    const origen = faker.helpers.arrayElement(ORIGENES);
    const metodoPago = faker.helpers.arrayElement(METODOS_PAGO);

    const numLineas = faker.number.int({ min: 1, max: 4 });
    const lineas = faker.helpers.arrayElements(PRODUCTOS, numLineas).map((producto) => {
      const cantidad = faker.number.int({ min: 1, max: 3 });
      const modsDisponibles = producto.mods;
      const modsSeleccionados = modsDisponibles.length
        ? faker.helpers.arrayElements(modsDisponibles, { min: 0, max: Math.min(2, modsDisponibles.length) })
        : [];
      return { producto, cantidad, modsSeleccionados, subtotal: producto.precio * cantidad };
    });

    const subtotal = lineas.reduce((acc, l) => acc + l.subtotal, 0);
    const impuesto = Math.round(subtotal * IVA_RATE * 100) / 100;
    const total = Math.round((subtotal + impuesto) * 100) / 100;

    statements.push(
      `INSERT INTO ordenes (id, fecha, enviado_en, subtotal, impuesto, total, cliente_nombre, cliente_telefono, cliente_correo, cliente_direccion, origen, metodo_pago, estado, codigo_recogida) VALUES (${sqlQuote(id)}, ${sqlQuote(fechaIso)}, ${sqlQuote(fechaIso)}, ${subtotal}, ${impuesto}, ${total}, ${sqlQuote(cliente.nombre)}, ${sqlQuote(cliente.telefono)}, ${sqlQuote(cliente.correo)}, ${sqlQuote(cliente.direccion)}, ${sqlQuote(origen)}, ${sqlQuote(metodoPago)}, 'completado', ${sqlQuote(codigo)});`,
    );

    for (const linea of lineas) {
      statements.push(
        `INSERT INTO detalle_orden (orden_id, producto_id, nombre_producto, cantidad, precio_unitario, subtotal, modificadores_seleccionados) VALUES (${sqlQuote(id)}, ${linea.producto.id}, ${sqlQuote(linea.producto.nombre)}, ${linea.cantidad}, ${linea.producto.precio}, ${linea.subtotal}, ${sqlQuote(JSON.stringify(linea.modsSeleccionados))});`,
      );
    }

    const previo = resumenClientes.get(cliente.telefono);
    if (!previo) {
      resumenClientes.set(cliente.telefono, {
        nombre: cliente.nombre,
        correo: cliente.correo,
        direccion: cliente.direccion,
        primera: fechaIso,
        ultima: fechaIso,
        pedidos: 1,
        gastado: total,
      });
    } else {
      previo.pedidos += 1;
      previo.gastado += total;
      if (fechaIso < previo.primera) previo.primera = fechaIso;
      if (fechaIso > previo.ultima) previo.ultima = fechaIso;
    }
  }
}

for (const [telefono, c] of resumenClientes) {
  statements.push(
    `INSERT INTO clientes (nombre, telefono, correo, direccion, primera_compra, ultima_compra, pedidos_total, gastado_total) VALUES (${sqlQuote(c.nombre)}, ${sqlQuote(telefono)}, ${sqlQuote(c.correo)}, ${sqlQuote(c.direccion)}, ${sqlQuote(c.primera)}, ${sqlQuote(c.ultima)}, ${c.pedidos}, ${Math.round(c.gastado * 100) / 100}) ON CONFLICT(telefono) DO UPDATE SET nombre = excluded.nombre, correo = excluded.correo, direccion = excluded.direccion, primera_compra = MIN(clientes.primera_compra, excluded.primera_compra), ultima_compra = MAX(clientes.ultima_compra, excluded.ultima_compra), pedidos_total = clientes.pedidos_total + excluded.pedidos_total, gastado_total = clientes.gastado_total + excluded.gastado_total;`,
  );
}

console.log(statements.join("\n"));
console.error(
  `-- Generadas ${statements.length} sentencias: ${resumenClientes.size} clientes, ${
    statements.filter((s) => s.startsWith("INSERT INTO ordenes")).length
  } órdenes.`,
);
