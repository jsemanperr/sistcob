// Simulación de compras para las dos tiendas (POS Pro y el restaurante en jsemanper.win).
// Cada cierto tiempo (al azar, más seguido a la hora de la comida y de la cena) el cron crea una venta de prueba
// marcada como simulada. Las del restaurante además avanzan solas por la cocina. Los avisos de Telegram se
// juntan para no llegar seguido. Todo se puede apagar y borrar desde Configuración o con /simulacion.

import { HttpError, exigir, leerConfig, offsetHoras, r2, r3, esGranel, sqlAuditar } from './lib.js';
import { crearVenta } from './ventas.js';
import { generarFaker } from './faker.js';
import { notificar, escTg } from './telegram.js';

const ESTADO = ['sim_prox_pos', 'sim_prox_rest', 'sim_ultimo_aviso', 'sim_pendiente'];
const IVA_RESTAURANTE = 0.16;
const NOMBRE_RESTAURANTE = 'Hamburguesas y Alitas';

const azar = (min, max) => min + Math.random() * (max - min);
const entero = (min, max) => Math.floor(azar(min, max + 1));
const elegir = (l) => l[Math.floor(Math.random() * l.length)];
function conPeso(pares) {
  const total = pares.reduce((s, [, p]) => s + p, 0);
  let x = Math.random() * total;
  for (const [v, p] of pares) { x -= p; if (x <= 0) return v; }
  return pares[pares.length - 1][0];
}
const pesos = (n) => `$${(Number(n) || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function leerEstado(env) {
  const { results } = await env.DB.prepare(`SELECT clave, valor FROM config WHERE clave IN (${ESTADO.map(() => '?').join(',')})`).bind(...ESTADO).all();
  return Object.fromEntries(results.map((f) => [f.clave, f.valor]));
}
async function guardarEstado(env, pares) {
  await env.DB.batch(Object.entries(pares).map(([k, v]) => (v === null
    ? env.DB.prepare('DELETE FROM config WHERE clave = ?').bind(k)
    : env.DB.prepare('INSERT INTO config (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor').bind(k, String(v)))));
}

function horaLocal(cfg, ms = Date.now()) {
  const d = new Date(ms + offsetHoras(cfg) * 3600_000);
  return d.getUTCHours() + d.getUTCMinutes() / 60;
}
export function enHorario(cfg, ms = Date.now()) {
  const h = horaLocal(cfg, ms);
  const ini = Number(cfg.sim_hora_inicio ?? 9);
  const fin = Number(cfg.sim_hora_fin ?? 22);
  return ini <= fin ? h >= ini && h < fin : h >= ini || h < fin;
}
/** Próxima venta: entre sim_cada_min y sim_cada_max minutos; en hora pico (13–16 y 19–21 h) un poco más seguido. */
export function siguienteVenta(cfg, desde = Date.now()) {
  let min = Number(cfg.sim_cada_min) || 15;
  let max = Number(cfg.sim_cada_max) || 40;
  if (max < min) [min, max] = [max, min];
  const h = horaLocal(cfg, desde);
  const pico = (h >= 13 && h < 16) || (h >= 19 && h < 21) ? 0.65 : 1;
  return new Date(desde + azar(min, max) * pico * 60_000).toISOString();
}

// ---------------------------------------------------------------- POS Pro
async function usuarioSimulador(env) {
  let u = await env.DB.prepare("SELECT id, nombre, usuario FROM usuarios WHERE usuario = 'simulador'").first();
  if (!u) {
    await env.DB.prepare("INSERT OR IGNORE INTO usuarios (nombre, usuario, rol, pass_hash, activo) VALUES ('Simulador (ventas de prueba)', 'simulador', 'cajero', '!sin-acceso', 0)").run();
    u = await env.DB.prepare("SELECT id, nombre, usuario FROM usuarios WHERE usuario = 'simulador'").first();
  }
  return { ...u, rol: 'cajero' };
}

/** Efectivo que "da" el cliente: exacto o el billete siguiente. */
function efectivoEntregado(total) {
  const opciones = [Math.ceil(total), Math.ceil(total / 10) * 10, Math.ceil(total / 50) * 50, Math.ceil(total / 100) * 100,
    Math.ceil(total / 200) * 200, Math.ceil(total / 500) * 500].filter((x) => x >= total);
  return r2(conPeso([[total, 2], ...opciones.map((x, i) => [x, 6 - i])]));
}

export async function simularVentaPos(env, cfg) {
  const permitir = cfg.permitir_sin_stock === '1';
  const { results: prods } = await env.DB.prepare(
    `SELECT id, nombre, precio, unidad, inventariable, stock FROM productos
      WHERE activo = 1 AND precio > 0 AND (inventariable = 0 OR stock >= 3 OR ? = 1) ORDER BY RANDOM() LIMIT 60`,
  ).bind(permitir ? 1 : 0).all();
  if (!prods.length) return null;
  const nLineas = Math.min(prods.length, conPeso([[1, 30], [2, 30], [3, 20], [4, 12], [5, 8]]));
  const items = prods.slice(0, nLineas).map((p) => {
    let cantidad = esGranel(p.unidad) ? r3(azar(0.25, 2)) : conPeso([[1, 70], [2, 20], [3, 7], [6, 3]]);
    if (p.inventariable && !permitir) cantidad = Math.min(cantidad, esGranel(p.unidad) ? r3(p.stock - 0.5) : Math.floor(p.stock - 1));
    return { producto_id: p.id, cantidad: Math.max(cantidad, esGranel(p.unidad) ? 0.1 : 1) };
  });
  const total = r2(items.reduce((s, it) => s + prods.find((p) => p.id === it.producto_id).precio * it.cantidad, 0));
  const metodo = conPeso([['efectivo', 55], ['tarjeta', 35], ['transferencia', 10]]);
  let cliente = null;
  if (Math.random() < 0.25) {
    cliente = await env.DB.prepare('SELECT id FROM clientes WHERE activo = 1 ORDER BY RANDOM() LIMIT 1').first();
  }
  const usuario = await usuarioSimulador(env);
  // El total real puede cambiar por promociones: se cobra con un margen y la venta calcula el cambio.
  const pagos = metodo === 'efectivo'
    ? [{ metodo, monto: efectivoEntregado(total) }]
    : [{ metodo, monto: total }];
  const body = { items, pagos, cliente_id: cliente?.id ?? null, notas: '🧪 Venta simulada (prueba)' };
  let res;
  try {
    res = await crearVenta(env, usuario, body, null, { simulada: true });
  } catch (e) {
    // Si una promoción bajó el total, el pago con tarjeta queda mayor a lo que falta: se reintenta con el total cotizado.
    if (metodo === 'efectivo' || !(e instanceof HttpError)) throw e;
    body.pagos = [{ metodo: 'efectivo', monto: efectivoEntregado(total) }];
    res = await crearVenta(env, usuario, body, null, { simulada: true });
  }
  const v = res.venta;
  return { tienda: 'pos', folio: v.folio, total: v.total, articulos: v.articulos, metodo: v.pagos[0]?.metodo || metodo };
}

// ---------------------------------------------------------------- Restaurante
const NOTAS = ['Sin cebolla en todo', 'Salsa aparte', 'Bien cocida la carne', 'Extra servilletas', 'Sin hielo', 'Cubiertos para 2',
  'Aderezo ranch extra', 'Para cumpleaños 🎂', 'Que no pique mucho'];

export async function simularOrdenRestaurante(env) {
  const R = env.REST_DB;
  if (!R) return null;
  const { results: prods } = await R.prepare(
    "SELECT id, nombre, precio, categoria, modificadores_disponibles FROM productos WHERE activo = 1 AND COALESCE(agotado, 0) = 0 AND precio > 0",
  ).all();
  if (!prods.length) return null;
  const porCat = (re) => prods.filter((p) => re.test(p.categoria));
  const platos = [];
  const fuerte = porCat(/hamburgues|alitas|pollo|wrap|hot/iu);
  const acomp = porCat(/papas|ensalad|acompa/iu);
  const bebidas = porCat(/bebida/iu);
  const postres = porCat(/postre/iu);
  const personas = conPeso([[1, 35], [2, 35], [3, 15], [4, 15]]);
  for (let i = 0; i < personas; i++) {
    if (fuerte.length) platos.push(elegir(fuerte));
    if (acomp.length && Math.random() < 0.55) platos.push(elegir(acomp));
    if (bebidas.length && Math.random() < 0.75) platos.push(elegir(bebidas));
  }
  if (postres.length && Math.random() < 0.2) platos.push(elegir(postres));
  if (!platos.length) platos.push(elegir(prods));

  // Junta los productos repetidos (con los mismos modificadores) en una sola línea.
  const lineas = new Map();
  for (const p of platos) {
    let mods = [];
    try { mods = JSON.parse(p.modificadores_disponibles || '[]'); } catch { mods = []; }
    const elegidos = mods.length && Math.random() < 0.35 ? [elegir(mods)] : [];
    const clave = `${p.id}|${elegidos.join(',')}`;
    const l = lineas.get(clave) || { p, mods: elegidos, cantidad: 0 };
    l.cantidad += 1;
    lineas.set(clave, l);
  }
  const det = [...lineas.values()].map((l) => {
    const precio = Math.round(l.p.precio * 100);
    return { ...l, precioCentavos: precio, subtotalCentavos: precio * l.cantidad };
  });

  const tipo = conPeso([['Comer aquí', 40], ['Para llevar', 38], ['Domicilio', 22]]);
  const origen = tipo === 'Domicilio' ? conPeso([['Uber Eats', 40], ['DoorDash', 30], ['Teléfono', 30]])
    : conPeso([['Mostrador', 85], ['Teléfono', 15]]);
  const metodo = origen === 'Uber Eats' || origen === 'DoorDash' ? 'Plataforma'
    : conPeso([['Efectivo', 45], ['Tarjeta', 45], ['Transferencia', 10]]);
  const persona = generarFaker('clientes', 1).registros[0];
  const mesa = tipo === 'Comer aquí' ? String(entero(1, 14)) : null;
  const nombre = tipo === 'Comer aquí' && Math.random() < 0.5 ? `Mesa ${mesa}` : persona.nombre.split(' ').slice(0, 2).join(' ');
  const telefono = tipo === 'Domicilio' || Math.random() < 0.3 ? String(persona.telefono || '').replace(/\D/gu, '').slice(-10) : '';
  const direccion = tipo === 'Domicilio' ? String(persona.direccion || 'Av. Reforma 100, Centro').slice(0, 200) : null;
  const notas = Math.random() < 0.22 ? elegir(NOTAS) : null;

  const subtotal = det.reduce((s, l) => s + l.subtotalCentavos, 0);
  const descuento = Math.random() < 0.08 ? Math.round(subtotal * 0.1) : 0;
  const base = subtotal - descuento;
  const impuesto = Math.round(base * IVA_RESTAURANTE);
  const propina = tipo === 'Comer aquí' && Math.random() < 0.6 ? Math.round(base * conPeso([[0.1, 60], [0.15, 30], [0.2, 10]])) : 0;
  const total = base + impuesto + propina;
  const id = crypto.randomUUID();
  const fecha = new Date().toISOString();
  const codigo = id.slice(0, 6).toUpperCase();
  const c = (n) => Math.round(n) / 100;

  await R.batch([
    R.prepare(`INSERT INTO ordenes (id, fecha, enviado_en, subtotal, impuesto, total, cliente_nombre, cliente_telefono, cliente_correo,
                 cliente_direccion, origen, metodo_pago, estado, codigo_recogida, tipo_servicio, mesa, notas, descuento, motivo_descuento,
                 propina, estado_cocina, simulada)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'completado', ?, ?, ?, ?, ?, ?, ?, 'nueva', 1)`)
      .bind(id, fecha, fecha, c(subtotal), c(impuesto), c(total), nombre, telefono, direccion, origen, metodo, codigo, tipo, mesa, notas,
        c(descuento), descuento ? 'Promoción del día' : null, c(propina)),
    ...det.map((l) => R.prepare(`INSERT INTO detalle_orden (orden_id, producto_id, nombre_producto, cantidad, precio_unitario, subtotal,
                 modificadores_seleccionados) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, l.p.id, l.p.nombre, l.cantidad, c(l.precioCentavos), c(l.subtotalCentavos), JSON.stringify(l.mods))),
  ]);
  return { tienda: 'rest', codigo, total: c(total), tipo, mesa, origen, platos: det.reduce((s, l) => s + l.cantidad, 0) };
}

/** Las órdenes simuladas pasan solas por la cocina: nueva → preparando → lista → entregada. */
export async function avanzarCocina(env, ahora = Date.now()) {
  const R = env.REST_DB;
  if (!R) return;
  const iso = (min) => new Date(ahora - min * 60_000).toISOString();
  const ya = new Date(ahora).toISOString();
  await R.batch([
    R.prepare("UPDATE ordenes SET estado_cocina = 'entregada', entregada_en = COALESCE(entregada_en, ?) WHERE simulada = 1 AND estado_cocina = 'lista' AND lista_en <= ?").bind(ya, iso(4)),
    R.prepare("UPDATE ordenes SET estado_cocina = 'lista', lista_en = COALESCE(lista_en, ?) WHERE simulada = 1 AND estado_cocina = 'preparando' AND cocina_inicio <= ?").bind(ya, iso(8)),
    R.prepare("UPDATE ordenes SET estado_cocina = 'preparando', cocina_inicio = COALESCE(cocina_inicio, ?) WHERE simulada = 1 AND estado_cocina = 'nueva' AND fecha <= ?").bind(ya, iso(2)),
  ]);
}

// ---------------------------------------------------------------- Avisos
function sumarPendiente(pend, r) {
  const p = pend || { pos: { n: 0, total: 0 }, rest: { n: 0, total: 0 } };
  p[r.tienda].n += 1;
  p[r.tienda].total = r2(p[r.tienda].total + r.total);
  p[r.tienda].ultima = r;
  return p;
}

function textoAviso(cfg, p) {
  const lineas = ['🧪 <b>Compras simuladas</b>'];
  if (p.pos.n) {
    const u = p.pos.ultima;
    lineas.push('', `🏪 <b>${escTg(cfg.tienda_nombre)}</b>: ${p.pos.n} venta${p.pos.n === 1 ? '' : 's'} · <b>${pesos(p.pos.total)}</b>`,
      `   Última: folio ${escTg(u.folio)} · ${r3(u.articulos)} art. · ${escTg(u.metodo)} · ${pesos(u.total)}`);
  }
  if (p.rest.n) {
    const u = p.rest.ultima;
    lineas.push('', `🍔 <b>${NOMBRE_RESTAURANTE}</b>: ${p.rest.n} orden${p.rest.n === 1 ? '' : 'es'} · <b>${pesos(p.rest.total)}</b>`,
      `   Última: #${escTg(u.codigo)} · ${escTg(u.tipo)}${u.mesa ? ` mesa ${escTg(u.mesa)}` : ''} · ${u.platos} platillo${u.platos === 1 ? '' : 's'} · ${pesos(u.total)}`);
  }
  lineas.push('', '<i>Son ventas de prueba. Puedes pausarlas o borrarlas con /simulacion.</i>');
  return lineas.join('\n');
}

async function avisar(env, cfg, estado, nuevas, ahora) {
  let pend = null;
  try { pend = estado.sim_pendiente ? JSON.parse(estado.sim_pendiente) : null; } catch { pend = null; }
  for (const r of nuevas) pend = sumarPendiente(pend, r);
  if (!pend || !(pend.pos.n || pend.rest.n)) return {};
  const cada = (Number(cfg.sim_aviso_cada) || 60) * 60_000;
  const ultimo = Date.parse(estado.sim_ultimo_aviso || '') || 0;
  if (ahora - ultimo < cada) return { sim_pendiente: JSON.stringify(pend) };
  await notificar(env, textoAviso(cfg, pend), {
    tipo: 'simulacion', permiso: 'reportes',
    teclado: [[['📊 Ventas de hoy', '/hoy'], ['⏸ Pausar simulación', '/simulacion off']]],
  });
  return { sim_pendiente: null, sim_ultimo_aviso: new Date(ahora).toISOString() };
}

// ---------------------------------------------------------------- Cron
export async function cronSimulacion(env, ahora = Date.now()) {
  const cfg = await leerConfig(env);
  // La cocina sigue avanzando aunque se apague la simulación o termine el horario.
  await avanzarCocina(env, ahora).catch((e) => console.error('sim cocina', e?.message || e));
  if (cfg.sim_activa !== '1') return [];
  // Antes de instalar la tienda (sin usuarios reales) no se simula nada.
  const reales = await env.DB.prepare("SELECT COUNT(*) AS n FROM usuarios WHERE usuario <> 'simulador'").first();
  if (!reales?.n) return [];
  const estado = await leerEstado(env);
  const cambios = {};
  const nuevas = [];
  const horario = enHorario(cfg, ahora);
  const tiendas = [['pos', 'sim_prox_pos', cfg.sim_pos === '1', () => simularVentaPos(env, cfg)],
    ['rest', 'sim_prox_rest', cfg.sim_restaurante === '1' && !!env.REST_DB, () => simularOrdenRestaurante(env)]];
  for (const [nombre, clave, activa, simular] of tiendas) {
    if (!activa) continue;
    const prox = Date.parse(estado[clave] || '');
    if (!Number.isFinite(prox)) { cambios[clave] = siguienteVenta(cfg, ahora); continue; }
    if (ahora < prox) continue;
    cambios[clave] = siguienteVenta(cfg, ahora);
    if (!horario) continue;
    try {
      const r = await simular();
      if (r) nuevas.push(r);
    } catch (e) {
      console.error(`sim ${nombre}`, e?.message || e);
    }
  }
  Object.assign(cambios, await avisar(env, cfg, estado, nuevas, ahora));
  if (Object.keys(cambios).length) await guardarEstado(env, cambios);
  return nuevas;
}

// ---------------------------------------------------------------- Estado, simular ya y borrar
export async function estadoSimulacion(env) {
  const cfg = await leerConfig(env);
  const estado = await leerEstado(env);
  const pos = await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN estado <> 'cancelada' THEN total END), 0) AS total FROM ventas WHERE simulada = 1").first();
  let rest = { n: 0, total: 0 };
  if (env.REST_DB) {
    rest = await env.REST_DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN estado <> 'cancelado' THEN total - propina END), 0) AS total FROM ordenes WHERE simulada = 1").first();
  }
  return {
    activa: cfg.sim_activa === '1',
    en_horario: enHorario(cfg),
    horario: `${cfg.sim_hora_inicio}:00 a ${cfg.sim_hora_fin}:00`,
    cada: `${cfg.sim_cada_min} a ${cfg.sim_cada_max} min`,
    restaurante_conectado: !!env.REST_DB,
    proxima: { pos: cfg.sim_pos === '1' ? estado.sim_prox_pos || null : null, rest: cfg.sim_restaurante === '1' ? estado.sim_prox_rest || null : null },
    simuladas: { pos: { n: pos.n, total: r2(pos.total) }, rest: { n: rest.n, total: r2(rest.total) } },
  };
}

export async function simularAhora(env, tienda = 'ambas') {
  const cfg = await leerConfig(env);
  const res = [];
  if (tienda === 'pos' || tienda === 'ambas') { const r = await simularVentaPos(env, cfg); if (r) res.push(r); }
  if (tienda === 'rest' || tienda === 'ambas') { const r = await simularOrdenRestaurante(env); if (r) res.push(r); }
  return res;
}

export async function borrarSimuladas(env, usuario, request) {
  const db = env.DB;
  const sim = 'SELECT id FROM ventas WHERE simulada = 1';
  const pagadas = "SELECT id FROM ventas WHERE simulada = 1 AND estado <> 'cancelada'";
  const antes = await db.prepare("SELECT COUNT(*) AS n FROM ventas WHERE simulada = 1").first();
  await db.batch([
    // Regresa la existencia de lo que se "vendió" (las canceladas ya la habían regresado).
    db.prepare(`UPDATE productos SET stock = stock + (SELECT COALESCE(SUM(vi.cantidad), 0) FROM venta_items vi WHERE vi.producto_id = productos.id AND vi.venta_id IN (${pagadas})),
                 actualizado = datetime('now')
               WHERE inventariable = 1 AND id IN (SELECT producto_id FROM venta_items WHERE venta_id IN (${pagadas}))`),
    db.prepare(`UPDATE clientes SET puntos = MAX(0, puntos - (SELECT COALESCE(SUM(puntos_ganados), 0) FROM ventas WHERE cliente_id = clientes.id AND id IN (${pagadas})))
               WHERE id IN (SELECT cliente_id FROM ventas WHERE id IN (${pagadas}) AND cliente_id IS NOT NULL)`),
    db.prepare(`DELETE FROM kardex WHERE referencia IN (SELECT 'Venta ' || id FROM ventas WHERE simulada = 1)
                 OR referencia IN (SELECT 'Cancelación venta ' || printf('%06d', id) FROM ventas WHERE simulada = 1)`),
    db.prepare(`UPDATE cotizaciones SET venta_id = NULL WHERE venta_id IN (${sim})`),
    db.prepare(`DELETE FROM devoluciones WHERE venta_id IN (${sim})`),
    db.prepare(`DELETE FROM pagos WHERE venta_id IN (${sim})`),
    db.prepare(`DELETE FROM venta_items WHERE venta_id IN (${sim})`),
    db.prepare('DELETE FROM ventas WHERE simulada = 1'),
  ]);
  let rest = 0;
  if (env.REST_DB) {
    const R = env.REST_DB;
    rest = (await R.prepare('SELECT COUNT(*) AS n FROM ordenes WHERE simulada = 1').first()).n;
    await R.batch([
      R.prepare('DELETE FROM detalle_orden WHERE orden_id IN (SELECT id FROM ordenes WHERE simulada = 1)'),
      R.prepare('DELETE FROM ordenes WHERE simulada = 1'),
    ]);
  }
  await db.batch([
    db.prepare("DELETE FROM config WHERE clave = 'sim_pendiente'"),
    sqlAuditar(env, usuario, 'simulacion_borrada', `Borró ${antes.n} ventas y ${rest} órdenes simuladas`, request),
  ]);
  return { pos: antes.n, rest };
}

export async function rutasSimulacion(env, yo, request, metodo, ruta, leerJson) {
  exigir(yo, 'config');
  if (ruta === '/simulacion' && metodo === 'GET') return estadoSimulacion(env);
  if (ruta === '/simulacion/ahora' && metodo === 'POST') {
    const b = await leerJson(request);
    const tienda = ['pos', 'rest', 'ambas'].includes(b.tienda) ? b.tienda : 'ambas';
    return { creadas: await simularAhora(env, tienda), estado: await estadoSimulacion(env) };
  }
  if (ruta === '/simulacion/borrar' && metodo === 'POST') {
    return { borradas: await borrarSimuladas(env, yo, request), estado: await estadoSimulacion(env) };
  }
  throw new HttpError(404, 'No encontrado');
}
