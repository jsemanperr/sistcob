// Generador de datos sintéticos de prueba (port de app/faker_tool.py) sin dependencias.
// Listas compactas en español de México; todo es ficticio y determinista por semilla.

export const TIPOS_FAKER = [
  { id: 'clientes', nombre: 'Clientes', campos: ['nombre', 'correo', 'telefono', 'direccion', 'rfc', 'curp', 'fecha_nacimiento'] },
  { id: 'productos', nombre: 'Productos', campos: ['nombre', 'descripcion', 'precio', 'stock', 'codigo_barras', 'categoria'] },
  { id: 'ventas', nombre: 'Ventas', campos: ['cliente', 'producto', 'cantidad', 'monto', 'fecha', 'metodo_pago'] },
  { id: 'empleados', nombre: 'Empleados', campos: ['nombre', 'puesto', 'salario', 'fecha_ingreso', 'rfc'] },
  { id: 'proveedores', nombre: 'Proveedores', campos: ['empresa', 'contacto', 'telefono', 'correo', 'direccion'] },
  { id: 'direcciones', nombre: 'Direcciones', campos: ['calle', 'numero', 'colonia', 'ciudad', 'estado', 'codigo_postal'] },
  { id: 'tarjetas', nombre: 'Tarjetas de prueba', campos: ['numero', 'titular', 'expiracion', 'cvv'] },
  { id: 'usuarios', nombre: 'Usuarios', campos: ['username', 'password', 'correo', 'fecha_registro'] },
];

const CAMPOS_POR_TIPO = Object.fromEntries(TIPOS_FAKER.map((t) => [t.id, t.campos]));
export const MAX_FAKER = 5000;

// ---------------------------------------------------------------- listas
const lista = (texto) => texto.split('|');

const NOMBRES_H = lista(
  'José|Juan|Luis|Carlos|Jorge|Miguel|Alejandro|Francisco|Javier|Fernando|Ricardo|Eduardo|Roberto|Daniel|Antonio|' +
  'Manuel|Pedro|Sergio|Raúl|Arturo|Héctor|Óscar|Andrés|Diego|Rafael|Gerardo|Alberto|Enrique|Ramón|Mario|Jesús|' +
  'Emiliano|Santiago|Mateo|Sebastián|Leonardo|Iván|Rodrigo|Gustavo|Ernesto|Armando|Guillermo|Hugo|Ángel|Martín|' +
  'Salvador|Pablo|Adrián|Víctor|Alfredo|Ignacio|Rubén|Felipe|Joaquín|Gabriel|Marco Antonio|Juan Carlos|José Luis|Julio|Tomás',
);
const NOMBRES_M = lista(
  'María|Guadalupe|Juana|Margarita|Verónica|Patricia|Leticia|Rosa|Elizabeth|Alejandra|Gabriela|Adriana|Claudia|Silvia|' +
  'Laura|Mónica|Sofía|Valentina|Regina|Camila|Ximena|Fernanda|Daniela|Andrea|Mariana|Paola|Karla|Diana|Lucía|' +
  'Isabel|Teresa|Carmen|Araceli|Lorena|Norma|Beatriz|Yolanda|Martha|Alicia|Elena|Natalia|Renata|Valeria|Victoria|' +
  'Fátima|Itzel|Citlali|Brenda|Liliana|Rocío|Esperanza|Cecilia|Angélica|Erika|Susana|Ana Laura|María José|Luz María|Dulce|Abril',
);
const APELLIDOS = lista(
  'Hernández|García|Martínez|López|González|Pérez|Rodríguez|Sánchez|Ramírez|Cruz|Flores|Gómez|Morales|Vázquez|' +
  'Jiménez|Reyes|Díaz|Torres|Gutiérrez|Ruiz|Mendoza|Aguilar|Ortiz|Moreno|Castillo|Romero|Álvarez|Méndez|Chávez|' +
  'Rivera|Juárez|Ramos|Domínguez|Herrera|Medina|Castro|Vargas|Guzmán|Velázquez|Muñoz|Rojas|Salazar|Contreras|' +
  'Luna|Ortega|Guerrero|Estrada|Bautista|Cortés|Soto|Alvarado|Espinoza|Lara|Ávila|Ríos|Cervantes|Silva|Delgado|Vega|Navarro',
);
const CALLES = lista(
  'Av. Reforma|Av. Insurgentes|Benito Juárez|Miguel Hidalgo|Morelos|Vicente Guerrero|Emiliano Zapata|Francisco I. Madero|' +
  '5 de Mayo|16 de Septiembre|20 de Noviembre|Av. Revolución|Independencia|Allende|Aldama|Matamoros|Venustiano Carranza|' +
  'Lázaro Cárdenas|Álvaro Obregón|Niños Héroes|Av. Universidad|Calz. de Tlalpan|Av. Juárez|Zaragoza|Guadalupe Victoria|' +
  'Josefa Ortiz de Domínguez|Nicolás Bravo|Melchor Ocampo|Ignacio Comonfort|Av. Constituyentes|Pino Suárez|Los Pinos|' +
  'Las Flores|Jacarandas|Fresno|Cedros|Sauce|Bugambilias|Av. del Trabajo|Río Bravo|Río Lerma|Paseo de la Reforma',
);
const COLONIAS = lista(
  'Centro|Del Valle|Roma Norte|Condesa|Narvarte|Doctores|Obrera|Agrícola Oriental|Santa María la Ribera|Industrial|' +
  'Moderna|Jardines del Sur|Las Águilas|Lomas Verdes|San Rafael|Guadalupe Inn|Juárez|Escandón|Portales|Nativitas|' +
  'Lindavista|San Pedro de los Pinos|Valle Dorado|Jardines de Morelos|Infonavit|Villa de las Flores|Benito Juárez|' +
  'Emiliano Zapata|La Joya|Las Américas|Arboledas|Bosques del Lago|Chapultepec|Providencia|Americana|Mitras Centro',
);
const CIUDADES = [
  ['Ciudad de México', 'Ciudad de México', '55'], ['Guadalajara', 'Jalisco', '33'], ['Zapopan', 'Jalisco', '33'],
  ['Monterrey', 'Nuevo León', '81'], ['San Nicolás de los Garza', 'Nuevo León', '81'], ['Puebla', 'Puebla', '222'],
  ['Toluca', 'Estado de México', '722'], ['Ecatepec', 'Estado de México', '55'], ['Naucalpan', 'Estado de México', '55'],
  ['León', 'Guanajuato', '477'], ['Querétaro', 'Querétaro', '442'], ['Mérida', 'Yucatán', '999'],
  ['Cancún', 'Quintana Roo', '998'], ['Tijuana', 'Baja California', '664'], ['Mexicali', 'Baja California', '686'],
  ['Hermosillo', 'Sonora', '662'], ['Chihuahua', 'Chihuahua', '614'], ['Ciudad Juárez', 'Chihuahua', '656'],
  ['Saltillo', 'Coahuila', '844'], ['Torreón', 'Coahuila', '871'], ['Aguascalientes', 'Aguascalientes', '449'],
  ['San Luis Potosí', 'San Luis Potosí', '444'], ['Morelia', 'Michoacán', '443'], ['Oaxaca', 'Oaxaca', '951'],
  ['Veracruz', 'Veracruz', '229'], ['Xalapa', 'Veracruz', '228'], ['Villahermosa', 'Tabasco', '993'],
  ['Tuxtla Gutiérrez', 'Chiapas', '961'], ['Culiacán', 'Sinaloa', '667'], ['Mazatlán', 'Sinaloa', '669'],
  ['Durango', 'Durango', '618'], ['Zacatecas', 'Zacatecas', '492'], ['Pachuca', 'Hidalgo', '771'],
  ['Cuernavaca', 'Morelos', '777'], ['Tepic', 'Nayarit', '311'], ['Colima', 'Colima', '312'],
  ['La Paz', 'Baja California Sur', '612'], ['Campeche', 'Campeche', '981'], ['Tlaxcala', 'Tlaxcala', '246'],
  ['Acapulco', 'Guerrero', '744'], ['Celaya', 'Guanajuato', '461'], ['Irapuato', 'Guanajuato', '462'],
];
const EMPRESA_PREFIJO = lista('Grupo|Comercializadora|Distribuidora|Abarrotes|Servicios|Industrias|Alimentos|Productos|Importadora|Corporativo|Lácteos|Empacadora');
const EMPRESA_NUCLEO = lista('del Norte|del Bajío|del Pacífico|del Golfo|del Sureste|Azteca|Maya|Del Valle|Central|Nacional|Integral|Unidos|Express|Premier|La Esperanza|San José');
const EMPRESA_SUFIJO = lista('S.A. de C.V.|S. de R.L. de C.V.|S.A.P.I. de C.V.|S.C.|S.A.');
const PUESTOS = lista(
  'Cajero|Cajera|Gerente de tienda|Subgerente|Encargado de almacén|Auxiliar de almacén|Repartidor|Vendedor de piso|' +
  'Supervisor de cajas|Contador|Auxiliar contable|Capturista|Jefe de compras|Comprador|Ejecutivo de ventas|' +
  'Recepcionista|Guardia de seguridad|Personal de limpieza|Carnicero|Panadero|Técnico en sistemas|Analista de datos|' +
  'Asistente administrativo|Coordinador de logística|Chofer|Promotor|Recursos humanos|Atención a clientes',
);
const CATEGORIAS = ['Abarrotes', 'Bebidas', 'Limpieza', 'Cuidado personal', 'Mascotas'];
// [productos, precio mínimo, precio máximo] por categoría (MXN).
const PRODUCTOS = {
  Abarrotes: [lista(
    'Frijol negro 1 kg|Frijol bayo 1 kg|Arroz súper extra 1 kg|Azúcar estándar 1 kg|Harina de maíz 1 kg|Aceite vegetal 1 L|' +
    'Atún en agua 140 g|Sopa de pasta 200 g|Chiles jalapeños 220 g|Mayonesa 390 g|Café soluble 120 g|Avena 400 g|' +
    'Lentejas 500 g|Sal de mesa 1 kg|Galletas marías 170 g|Puré de tomate 210 g|Leche entera 1 L|Huevo blanco 12 pzas|Tortillas 1 kg|Pan de caja 680 g',
  ), 12, 180],
  Bebidas: [lista(
    'Refresco de cola 600 ml|Refresco de cola 2 L|Agua natural 1.5 L|Agua mineral 600 ml|Jugo de naranja 1 L|' +
    'Néctar de mango 1 L|Bebida de horchata 1 L|Té helado 500 ml|Bebida isotónica 1 L|Agua de jamaica 1 L|' +
    'Refresco de toronja 600 ml|Café frío 281 ml|Bebida de soya 946 ml|Garrafón de agua 20 L',
  ), 10, 120],
  Limpieza: [lista(
    'Detergente en polvo 1 kg|Cloro 1 L|Jabón de barra 400 g|Limpiador multiusos 1 L|Lavatrastes líquido 750 ml|' +
    'Suavizante de telas 850 ml|Papel higiénico 4 rollos|Servilletas 500 pzas|Fibra verde 3 pzas|Bolsas para basura 10 pzas|' +
    'Desengrasante 500 ml|Aromatizante en aerosol 400 ml|Escoba de plástico|Trapeador de algodón',
  ), 15, 220],
  'Cuidado personal': [lista(
    'Shampoo 750 ml|Acondicionador 400 ml|Jabón de tocador 150 g|Pasta dental 100 ml|Cepillo dental|Desodorante en barra 50 g|' +
    'Crema corporal 400 ml|Papel facial 90 pzas|Rastrillo desechable 3 pzas|Toallas femeninas 10 pzas|Gel para cabello 250 g|' +
    'Protector solar 120 ml|Enjuague bucal 500 ml|Pañales etapa 3 40 pzas',
  ), 20, 350],
  Mascotas: [lista(
    'Croquetas para perro adulto 4 kg|Croquetas para perro cachorro 2 kg|Alimento para gato 1.5 kg|Arena para gato 5 kg|' +
    'Alimento húmedo para perro 100 g|Alimento húmedo para gato 85 g|Premios para perro 200 g|Shampoo para mascotas 500 ml|' +
    'Juguete mordedera|Collar ajustable|Alimento para peces 30 g|Croquetas para perro adulto 20 kg',
  ), 18, 950],
};
const ADJETIVOS = lista('de calidad premium|económico|rendidor|de uso diario|de marca nacional|en presentación familiar|de gran sabor|práctico');
const USOS = lista('ideal para la despensa|perfecto para el hogar|para toda la familia|para el negocio|de venta rápida|con excelente rotación');
const METODOS_PAGO = ['efectivo', 'tarjeta', 'transferencia'];
const ESTADOS_CURP = lista('AS|BC|BS|CC|CL|CM|CS|CH|DF|DG|GT|GR|HG|JC|MC|MN|MS|NT|NL|OC|PL|QT|QR|SP|SL|SR|TC|TS|TL|VZ|YN|ZS');
const LETRAS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DIGITOS = '0123456789';
const ALFANUM = LETRAS + DIGITOS;
const ALFANUM_PASS = LETRAS + LETRAS.toLowerCase() + DIGITOS;

// ---------------------------------------------------------------- azar
// mulberry32: PRNG de 32 bits, pequeño y determinista.
function crearAleatorio(semilla) {
  const bajo = semilla >>> 0;
  const alto = Math.floor(semilla / 4294967296) >>> 0;
  let estado = (bajo ^ Math.imul(alto, 0x9e3779b1)) >>> 0;
  const rng = () => {
    estado = (estado + 0x6d2b79f5) >>> 0;
    let t = estado;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ent = (min, max) => min + Math.floor(rng() * (max - min + 1));
  const elegir = (arr) => arr[Math.floor(rng() * arr.length)];
  const cadena = (alfabeto, n) => Array.from({ length: n }, () => elegir(alfabeto)).join('');
  return { rng, ent, elegir, cadena };
}

function semillaAleatoria() {
  const buf = new Uint32Array(2);
  crypto.getRandomValues(buf);
  return (buf[0] & 0x1fffff) * 4294967296 + buf[1]; // entero seguro < 2^53
}

// ---------------------------------------------------------------- fechas
const DIA_MS = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const pad = (n, largo = 2) => String(n).padStart(largo, '0');
const hoyUTC = () => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
const restarAnios = (ms, anios, dias = 0) => {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear() - anios, d.getUTCMonth(), d.getUTCDate() + dias);
};
const fechaEntre = (a, ms1, ms2) => ms1 + a.ent(0, Math.round((ms2 - ms1) / DIA_MS)) * DIA_MS;
// Edad cumplida entre 18 y 90 años.
const nacimiento = (a, hoy) => fechaEntre(a, restarAnios(hoy, 91, 1), restarAnios(hoy, 18));
const yymmdd = (ms) => iso(ms).slice(2).replaceAll('-', '');

// ---------------------------------------------------------------- piezas
function persona(a) {
  const sexo = a.rng() < 0.5 ? 'H' : 'M';
  const nombre = a.elegir(sexo === 'H' ? NOMBRES_H : NOMBRES_M);
  return { sexo, nombre: `${nombre} ${a.elegir(APELLIDOS)} ${a.elegir(APELLIDOS)}` };
}

// Igual que identificadores_mx de Python: letras al azar + fecha; no corresponden a personas reales.
function identificadoresMx(a, nac, sexo) {
  const fecha = yymmdd(nac);
  const rfc = a.cadena(LETRAS, 4) + fecha + a.cadena(ALFANUM, 3);
  const curp = a.cadena(LETRAS, 4) + fecha + (sexo || a.elegir('HM')) + a.elegir(ESTADOS_CURP) +
    a.cadena(LETRAS, 3) + a.elegir(DIGITOS) + a.elegir(ALFANUM);
  return { rfc, curp };
}

function baseCorreo(nombre, a) {
  const base = nombre.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'usuario';
  return `${base.slice(0, 20)}${a.ent(10, 99)}`;
}
// Dominio reservado para pruebas (RFC 2606): nunca un proveedor real.
const correoDesdeNombre = (nombre, a) => `${baseCorreo(nombre, a)}@example.com`;

function telefono(a, lada) {
  const l = lada || a.elegir(CIUDADES)[2];
  const resto = a.cadena(DIGITOS, 10 - l.length);
  return l.length === 2 ? `${l} ${resto.slice(0, 4)} ${resto.slice(4)}` : `${l} ${resto.slice(0, 3)} ${resto.slice(3)}`;
}

function domicilio(a) {
  const [ciudad, estado, lada] = a.elegir(CIUDADES);
  const numero = String(a.ent(1, 2999)) + (a.rng() < 0.2 ? ` Int. ${a.ent(1, 40)}` : '');
  return { calle: a.elegir(CALLES), numero, colonia: a.elegir(COLONIAS), ciudad, estado, codigo_postal: pad(a.ent(1000, 99999), 5), lada };
}
const domicilioTexto = (d) => `${d.calle} ${d.numero}, Col. ${d.colonia}, ${d.ciudad}, ${d.estado}, C.P. ${d.codigo_postal}`;

function ean13(a) {
  const base = '750' + a.cadena(DIGITOS, 9);
  let suma = 0;
  for (let i = 0; i < 12; i++) suma += Number(base[i]) * (i % 2 ? 3 : 1);
  return base + ((10 - (suma % 10)) % 10);
}

const dinero = (a, min, max) => a.ent(Math.round(min * 100), Math.round(max * 100)) / 100;

function empresa(a) {
  const nucleo = a.rng() < 0.5 ? a.elegir(APELLIDOS) + ' ' + a.elegir(EMPRESA_NUCLEO) : a.elegir(EMPRESA_NUCLEO);
  return `${a.elegir(EMPRESA_PREFIJO)} ${nucleo} ${a.elegir(EMPRESA_SUFIJO)}`;
}

function producto(a) {
  const categoria = a.elegir(CATEGORIAS);
  const [nombres, min, max] = PRODUCTOS[categoria];
  return { nombre: a.elegir(nombres), categoria, min, max };
}

// ---------------------------------------------------------------- generación
const GENERADORES = {
  clientes(a, hoy) {
    const p = persona(a);
    const nac = nacimiento(a, hoy);
    const { rfc, curp } = identificadoresMx(a, nac, p.sexo);
    const d = domicilio(a);
    return {
      nombre: p.nombre, correo: correoDesdeNombre(p.nombre, a), telefono: telefono(a, d.lada),
      direccion: domicilioTexto(d), rfc, curp, fecha_nacimiento: iso(nac),
    };
  },
  productos(a) {
    const p = producto(a);
    return {
      nombre: p.nombre,
      descripcion: `${p.nombre} ${a.elegir(ADJETIVOS)}, ${a.elegir(USOS)}.`,
      precio: dinero(a, p.min, p.max), stock: a.ent(0, 500), codigo_barras: ean13(a), categoria: p.categoria,
    };
  },
  ventas(a, hoy) {
    return {
      cliente: persona(a).nombre, producto: producto(a).nombre, cantidad: a.ent(1, 8),
      monto: dinero(a, 50, 5000), fecha: iso(hoy - a.ent(0, 182) * DIA_MS), metodo_pago: a.elegir(METODOS_PAGO),
    };
  },
  empleados(a, hoy) {
    const p = persona(a);
    const nac = nacimiento(a, hoy);
    // El ingreso no puede ser antes de los 18 años del empleado.
    const desde = Math.max(restarAnios(hoy, 10), restarAnios(nac, -18));
    return {
      nombre: p.nombre, puesto: a.elegir(PUESTOS), salario: dinero(a, 8000, 60000),
      fecha_ingreso: iso(fechaEntre(a, desde, hoy)), rfc: identificadoresMx(a, nac, p.sexo).rfc,
    };
  },
  proveedores(a) {
    const contacto = persona(a).nombre;
    const d = domicilio(a);
    return {
      empresa: empresa(a), contacto, telefono: telefono(a, d.lada),
      correo: correoDesdeNombre(contacto, a), direccion: domicilioTexto(d),
    };
  },
  direcciones(a) {
    const { lada, ...d } = domicilio(a);
    return d;
  },
  tarjetas(a, hoy, indice) {
    // Marcadores deliberadamente inválidos; nunca generan credenciales de pago.
    const exp = new Date(hoy + a.ent(30, 1800) * DIA_MS);
    return {
      numero: `TARJETA-PRUEBA-${pad(indice + 1, 8)}`, titular: persona(a).nombre,
      expiracion: `${pad(exp.getUTCMonth() + 1)}/${exp.getUTCFullYear()}`, cvv: 'NO-VALIDO',
    };
  },
  usuarios(a, hoy) {
    const username = baseCorreo(persona(a).nombre, a);
    // Segundos al azar en los últimos 3 años (relativo a hoy UTC para ser determinista).
    const desde = restarAnios(hoy, 3);
    const registro = desde + a.ent(0, Math.floor((hoy - desde) / 1000)) * 1000;
    return {
      username, password: a.cadena(ALFANUM_PASS, 16), correo: `${username}@example.com`,
      fecha_registro: new Date(registro).toISOString().slice(0, 19),
    };
  },
};

function validarTipo(tipo) {
  if (!Object.hasOwn(CAMPOS_POR_TIPO, tipo)) {
    throw new Error(`Tipo de dato no válido. Opciones: ${Object.keys(CAMPOS_POR_TIPO).join(', ')}`);
  }
}

export function generarFaker(tipo, cantidad, { semilla } = {}) {
  validarTipo(tipo);
  if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > MAX_FAKER) {
    throw new Error(`La cantidad debe ser un entero entre 1 y ${MAX_FAKER}`);
  }
  if (typeof semilla === 'string' && /^\d{1,16}$/.test(semilla)) semilla = Number(semilla);
  if (semilla === undefined || semilla === null) semilla = semillaAleatoria();
  else if (!Number.isSafeInteger(semilla) || semilla < 0) {
    throw new Error('La semilla debe ser un entero entre 0 y 9007199254740991');
  }
  const a = crearAleatorio(semilla);
  const hoy = hoyUTC();
  const generar = GENERADORES[tipo];
  const registros = [];
  for (let i = 0; i < cantidad; i++) registros.push(generar(a, hoy, i));
  return { semilla, registros };
}

// ---------------------------------------------------------------- exportación
const ES_NUMERO = /^[+-]?\d+(\.\d+)?$/;

function celdaCsv(valor) {
  let texto = valor === null || valor === undefined ? '' : String(valor);
  // Neutraliza inyección de fórmulas en hojas de cálculo (salvo números simples).
  if (/^[=+\-@\t\r]/.test(texto) && !ES_NUMERO.test(texto)) texto = `'${texto}`;
  return /[",\r\n]/.test(texto) ? `"${texto.replaceAll('"', '""')}"` : texto;
}

function valorSql(valor) {
  if (valor === null || valor === undefined) return 'NULL';
  if (typeof valor === 'number' && Number.isFinite(valor)) return String(valor);
  return `'${String(valor).replaceAll("'", "''")}'`;
}

export function exportarFaker(registros, tipo, formato) {
  validarTipo(tipo);
  const campos = CAMPOS_POR_TIPO[tipo];
  if (formato === 'json') {
    return { contenido: JSON.stringify(registros, null, 2), mime: 'application/json; charset=utf-8', extension: 'json' };
  }
  if (formato === 'csv') {
    const lineas = [campos.map(celdaCsv).join(',')];
    for (const r of registros) lineas.push(campos.map((c) => celdaCsv(r[c])).join(','));
    return { contenido: '﻿' + lineas.join('\r\n') + '\r\n', mime: 'text/csv; charset=utf-8', extension: 'csv' };
  }
  if (formato === 'sql') {
    const tabla = `faker_${tipo}`;
    const columnas = campos.map((c) => `"${c}"`).join(', ');
    const lineas = [`CREATE TABLE IF NOT EXISTS ${tabla} (${campos.map((c) => `"${c}" TEXT`).join(', ')});`];
    for (const r of registros) {
      lineas.push(`INSERT INTO ${tabla} (${columnas}) VALUES (${campos.map((c) => valorSql(r[c])).join(', ')});`);
    }
    return { contenido: lineas.join('\n') + '\n', mime: 'application/sql; charset=utf-8', extension: 'sql' };
  }
  throw new Error('Formato de exportación no válido. Opciones: json, csv, sql');
}
