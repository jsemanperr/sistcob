// Bot de Telegram: vincular chats con usuarios del POS, alertas en tiempo real, comandos de consulta y resumen diario.
import {
  HttpError, json, leerJson, texto, exigir, puede, r2, r3, esGranel, leerConfig, offsetHoras, rangoUtc, auditar, validarConfig, LOGIN_MAX, verificarBloqueo, registrarFallo,
} from './lib.js';
import { datosDashboard, cargarFaker, aplicarAbono } from './api.js';
import { generarFaker, exportarFaker, TIPOS_FAKER } from './faker.js';
import { registrarGasto, categoriasGasto, calcularAvisos } from './gastos.js';
import { estadoSimulacion, simularAhora, borrarSimuladas } from './simulacion.js';

const API = (env) => env.TELEGRAM_API || 'https://api.telegram.org';
const VIGENCIA_CODIGO = 10 * 60;

// ---------- Utilidades ----------
export const escTg = (s) => String(s ?? '').replace(/[&<>]/gu, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const pesos = (n) => `${Number(n) < 0 ? '-' : ''}$${Math.abs(Number(n) || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fechaLocal = (cfg, dias = 0) => new Date(Date.now() + offsetHoras(cfg) * 3600_000 + dias * 86400_000).toISOString().slice(0, 10);
/** "2026-12-14 03:10:00" (UTC de la base) → "13/12 21:10" en la hora de la tienda. */
const horaLocal = (cfg, utc, conFecha = true) => {
  const t = Date.parse(`${String(utc || '').replace(' ', 'T')}Z`);
  if (!Number.isFinite(t)) return '';
  const d = new Date(t + offsetHoras(cfg) * 3600_000).toISOString();
  return conFecha ? `${d.slice(8, 10)}/${d.slice(5, 7)} ${d.slice(11, 16)}` : d.slice(11, 16);
};
const ahoraLocal = (cfg) => new Date(Date.now() + offsetHoras(cfg) * 3600_000).toISOString().slice(11, 16);
/** [['Texto', '/comando'], ['Texto', {url}]] por fila → inline_keyboard. */
const botonera = (filas) => ({
  inline_keyboard: filas.filter((f) => f?.length).map((f) => f.map(([t, d]) => (typeof d === 'object' ? { text: t, url: d.url } : { text: t, callback_data: String(d).slice(0, 64) }))),
});

async function configTelegram(env) {
  const { results } = await env.DB.prepare("SELECT clave, valor FROM config WHERE clave IN ('telegram_token','telegram_secreto','telegram_bot')").all();
  const c = Object.fromEntries(results.map((f) => [f.clave, f.valor]));
  return { token: env.TELEGRAM_BOT_TOKEN || c.telegram_token || '', secreto: c.telegram_secreto || '', bot: c.telegram_bot || '' };
}

async function guardarConfig(env, pares) {
  await env.DB.batch(Object.entries(pares).map(([k, v]) => (v === null
    ? env.DB.prepare('DELETE FROM config WHERE clave = ?').bind(k)
    : env.DB.prepare('INSERT INTO config (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor').bind(k, String(v)))));
}

export async function llamarTelegram(env, token, metodo, cuerpo, { multipart = false } = {}) {
  const r = await fetch(`${API(env)}/bot${token}/${metodo}`, multipart
    ? { method: 'POST', body: cuerpo }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo || {}) });
  const d = await r.json().catch(() => ({ ok: false, description: `HTTP ${r.status}` }));
  if (!d.ok) throw new Error(d.description || 'Telegram rechazó la petición');
  return d.result;
}

function seguroIgual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

async function enviar(env, token, chatId, textoHtml, extra = {}) {
  return llamarTelegram(env, token, 'sendMessage', {
    chat_id: chatId, text: textoHtml.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true, ...extra,
  });
}

// ---------- Alertas ----------
/**
 * Manda una alerta a los chats vinculados con alertas activas cuyo usuario tenga el permiso indicado.
 * Nunca lanza: una falla de Telegram no debe romper una venta.
 */
export async function notificar(env, mensaje, { permiso = 'reportes', tipo = 'general', teclado = null } = {}) {
  try {
    const tg = await configTelegram(env);
    if (!tg.token) return;
    const cfg = await leerConfig(env);
    if (cfg[`tg_alerta_${tipo}`] === '0') return;
    const { results } = await env.DB.prepare(
      `SELECT c.chat_id, u.rol FROM telegram_chats c JOIN usuarios u ON u.id = c.usuario_id WHERE c.alertas = 1 AND u.activo = 1`,
    ).all();
    const destinos = results.filter((c) => puede({ rol: c.rol }, permiso));
    const extra = teclado ? { reply_markup: botonera(teclado) } : {};
    await Promise.allSettled(destinos.map((c) => enviar(env, tg.token, c.chat_id, mensaje, extra)));
  } catch (e) {
    console.error('No se pudo notificar por Telegram', e?.message || e);
  }
}

export const enFondo = (ctx, promesa) => { if (ctx?.waitUntil) ctx.waitUntil(promesa); else return promesa; };

export function alertaVenta(cfg, v) {
  const min = Number(cfg.tg_venta_minima) || 0;
  if (!(min > 0) || v.total < min) return null;
  return `💰 <b>Venta grande ${escTg(v.folio)}</b>\n${pesos(v.total)} · ${escTg(v.caja || '')} · ${escTg(v.cajero || '')}`
    + `${v.cliente ? `\n👤 ${escTg(v.cliente)}` : ''}\n${v.items.slice(0, 6).map((i) => `• ${escTg(i.nombre)} × ${i.cantidad}`).join('\n')}`
    + `${v.items.length > 6 ? `\n… y ${v.items.length - 6} más` : ''}`;
}

/** Productos que con esta venta quedaron en o debajo del mínimo (y antes estaban arriba). */
export async function alertaStock(env, v) {
  const ids = [...new Set(v.items.map((i) => i.producto_id).filter(Boolean))];
  if (!ids.length) return null;
  const { results } = await env.DB.prepare(
    `SELECT id, nombre, stock, stock_min, unidad FROM productos WHERE inventariable = 1 AND stock_min > 0 AND stock <= stock_min
      AND id IN (${ids.map(() => '?').join(',')})`,
  ).bind(...ids).all();
  const cruzaron = results.filter((p) => {
    const vendido = v.items.filter((i) => i.producto_id === p.id).reduce((s, i) => s + i.cantidad, 0);
    return p.stock + vendido > p.stock_min;
  });
  if (!cruzaron.length) return null;
  return `📦 <b>Stock bajo</b>\n${cruzaron.map((p) => `• ${escTg(p.nombre)}: quedan <b>${r2(p.stock)}</b> ${escTg(p.unidad)} (mínimo ${r2(p.stock_min)})`).join('\n')}`;
}

/** Avisa una sola vez por turno cuando el efectivo de la caja pasa el tope configurado. */
export async function avisoTopeEfectivo(env, cfg, turnoId) {
  const tope = Number(cfg.tope_efectivo) || 0;
  if (!(tope > 0) || !turnoId) return;
  const ya = await env.DB.prepare("SELECT valor FROM config WHERE clave = 'tg_tope_turno'").first();
  if (String(ya?.valor || '') === String(turnoId)) return;
  const { resumenTurno } = await import('./ventas.js');
  const t = await env.DB.prepare('SELECT t.*, u.nombre AS usuario FROM turnos t JOIN usuarios u ON u.id = t.usuario_id WHERE t.id = ? AND t.cerrado IS NULL').bind(turnoId).first();
  if (!t) return;
  const c = await resumenTurno(env, t);
  if (c.efectivo_esperado <= tope) return;
  await env.DB.prepare("INSERT INTO config (clave, valor) VALUES ('tg_tope_turno', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor").bind(String(turnoId)).run();
  const ret = c.cajon?.retiro;
  await notificar(env, `💰 <b>${escTg(t.caja)} pasó el tope de efectivo</b>\nHay ${pesos(c.efectivo_esperado)} (tope ${pesos(tope)}) · ${escTg(t.usuario || '')}`
    + `${ret ? `\nRetiro sugerido: ${escTg(piezasTg(ret.piezas))} = <b>${pesos(ret.monto)}</b>` : ''}`, {
    tipo: 'caja', teclado: [[['🗃 Billetes y monedas', '/cajon'], ['💰 Cajas', '/cajas']]],
  });
}

export function alertaCorte(c) {
  const t = c.turno;
  const d = Number(t.diferencia) || 0;
  let den = '';
  if (t.denominaciones) {
    const o = typeof t.denominaciones === 'string' ? JSON.parse(t.denominaciones) : t.denominaciones;
    let b = 0; let m = 0;
    for (const [v, n] of Object.entries(o)) { if (Number(v) >= 20) b += Number(v) * n; else m += Number(v) * n; }
    const difs = (c.cajon?.arqueo || []).filter((f) => f.diferencia).map((f) => `${fmtDenTg(f.valor)} ${f.diferencia > 0 ? '+' : ''}${f.diferencia}`);
    den = `${piezasTg(o)}\nBilletes $${r2(b).toFixed(2)} · Monedas $${r2(m).toFixed(2)}${difs.length ? `\nvs. estimado: ${difs.join(', ')}` : ''}`;
  }
  return `🔒 <b>Corte Z · ${escTg(t.caja)}</b>\nCajero: ${escTg(t.usuario || '')}\nVentas: <b>${pesos(c.ventas.total)}</b> (${c.ventas.tickets} tickets)\n`
    + `${Object.entries(c.por_metodo).map(([m, v]) => `• ${escTg(m)}: ${pesos(v)}`).join('\n')}\n`
    + `Efectivo esperado: ${pesos(t.esperado ?? c.efectivo_esperado)}\nContado: ${pesos(t.contado)}\n`
    + `${Math.abs(d) < 0.01 ? '✅ Cuadró exacto' : `${d > 0 ? '🔵 Sobrante' : '🔴 Faltante'}: <b>${pesos(Math.abs(d))}</b>`}`
    + `${den ? `\n💵 ${escTg(den)}` : ''}${t.notas ? `\n📝 ${escTg(t.notas)}` : ''}`;
}

async function huella(token) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${token}|${JSON.stringify(COMANDOS)}`)); // cambia si cambian los comandos → se vuelven a registrar
  return [...new Uint8Array(h)].slice(0, 8).map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Valida el token, registra el webhook con un secreto nuevo y los comandos, y guarda la configuración. */
async function registrarBot(env, token, origen) {
  let yoBot;
  try { yoBot = await llamarTelegram(env, token, 'getMe'); } catch (e) { throw Object.assign(new Error(`Telegram no aceptó el token: ${e.message}`), { status: 400 }); }
  const secreto = [...crypto.getRandomValues(new Uint8Array(24))].map((x) => x.toString(16).padStart(2, '0')).join('');
  try {
    await llamarTelegram(env, token, 'setWebhook', {
      url: `${origen}/api/telegram/webhook`, secret_token: secreto, allowed_updates: ['message', 'callback_query'], drop_pending_updates: true,
    });
    await llamarTelegram(env, token, 'setMyCommands', { commands: COMANDOS.map(([command, description]) => ({ command, description })) });
  } catch (e) { throw Object.assign(new Error(`No se pudo registrar el webhook: ${e.message}`), { status: 502 }); }
  await guardarConfig(env, {
    telegram_token: env.TELEGRAM_BOT_TOKEN ? null : token, telegram_secreto: secreto, telegram_bot: yoBot.username, telegram_huella: await huella(token),
  });
  return yoBot;
}

/**
 * Si el token llegó como secreto del Worker (TELEGRAM_BOT_TOKEN) y aún no se registra
 * (o cambió), conecta el bot solo. Se dispara desde /api/salud en el dominio público.
 */
export async function autoConfigurarTelegram(env, url) {
  if (!env.TELEGRAM_BOT_TOKEN || url.hostname.endsWith('.workers.dev') || ['localhost', '127.0.0.1'].includes(url.hostname)) return;
  const f = await env.DB.prepare("SELECT valor FROM config WHERE clave = 'telegram_huella'").first();
  if (f?.valor === await huella(env.TELEGRAM_BOT_TOKEN)) return;
  const bot = await registrarBot(env, env.TELEGRAM_BOT_TOKEN, url.origin);
  await env.DB.prepare('INSERT INTO auditoria (usuario_id, accion, detalle, ip) VALUES (NULL, ?, ?, ?)').bind('telegram_conectado', `@${bot.username} (automático)`, 'sistema').run();
}

// ---------- Rutas del POS (/api/telegram/...) ----------
export async function rutasTelegram(env, yo, request, partes, metodo, url) {
  const tg = await configTelegram(env);
  const sub = partes[1] || '';
  if (!sub && metodo === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT c.chat_id, c.nombre, c.alertas, c.creado, u.nombre AS usuario FROM telegram_chats c JOIN usuarios u ON u.id = c.usuario_id
        ${puede(yo, 'usuarios') ? '' : 'WHERE c.usuario_id = ?'} ORDER BY c.creado DESC`,
    ).bind(...(puede(yo, 'usuarios') ? [] : [yo.id])).all();
    return json({ conectado: !!tg.token, bot: tg.bot, desde_secreto: !!env.TELEGRAM_BOT_TOKEN, chats: results });
  }
  if (sub === 'configurar' && metodo === 'POST') {
    exigir(yo, 'usuarios');
    const b = await leerJson(request);
    const token = env.TELEGRAM_BOT_TOKEN || texto(b.token, 'Token del bot', { max: 100, requerido: true });
    if (!/^\d{5,15}:[\w-]{30,60}$/u.test(token)) throw new HttpError(400, 'Ese no parece un token de BotFather (se ve como 123456789:ABC...)');
    let yoBot;
    try { yoBot = await registrarBot(env, token, url.origin); } catch (e) { throw new HttpError(e.status || 400, e.message); }
    await auditar(env, yo, 'telegram_conectado', `@${yoBot.username}`, request);
    return json({ ok: true, bot: yoBot.username });
  }
  if (sub === 'desconectar' && metodo === 'POST') {
    exigir(yo, 'usuarios');
    if (tg.token) await llamarTelegram(env, tg.token, 'deleteWebhook', {}).catch(() => {});
    await guardarConfig(env, { telegram_token: null, telegram_secreto: null, telegram_bot: null, telegram_huella: null });
    await env.DB.prepare('DELETE FROM telegram_chats').run();
    await auditar(env, yo, 'telegram_desconectado', null, request);
    return json({ ok: true });
  }
  if (sub === 'vincular' && metodo === 'POST') {
    if (!tg.token) throw new HttpError(409, 'Primero un administrador debe conectar el bot en Configuración → Telegram');
    const n = crypto.getRandomValues(new Uint32Array(1))[0] % 900000 + 100000;
    const codigo = String(n);
    const ahora = Math.floor(Date.now() / 1000);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM telegram_codigos WHERE expira < ? OR usuario_id = ?').bind(ahora, yo.id),
      env.DB.prepare('INSERT INTO telegram_codigos (codigo, usuario_id, expira) VALUES (?, ?, ?)').bind(codigo, yo.id, ahora + VIGENCIA_CODIGO),
    ]);
    return json({ codigo, bot: tg.bot, enlace: `https://t.me/${tg.bot}?start=${codigo}`, minutos: VIGENCIA_CODIGO / 60 });
  }
  if (sub === 'prueba' && metodo === 'POST') {
    if (!tg.token) throw new HttpError(409, 'El bot no está conectado');
    const { results } = await env.DB.prepare('SELECT chat_id FROM telegram_chats WHERE usuario_id = ?').bind(yo.id).all();
    if (!results.length) throw new HttpError(409, 'Aún no vinculas ningún chat');
    await Promise.all(results.map((c) => enviar(env, tg.token, c.chat_id, `✅ <b>Prueba de POS Pro</b>\nHola ${escTg(yo.nombre)}, las alertas llegan bien.`)));
    return json({ ok: true, enviados: results.length });
  }
  if (sub === 'chats' && partes[2]) {
    const chat = await env.DB.prepare('SELECT * FROM telegram_chats WHERE chat_id = ?').bind(partes[2]).first();
    if (!chat || (chat.usuario_id !== yo.id && !puede(yo, 'usuarios'))) throw new HttpError(404, 'Chat no encontrado');
    if (metodo === 'DELETE') {
      await env.DB.prepare('DELETE FROM telegram_chats WHERE chat_id = ?').bind(chat.chat_id).run();
      if (tg.token) enviar(env, tg.token, chat.chat_id, '🔌 Este chat se desvinculó del POS.').catch(() => {});
      return json({ ok: true });
    }
    if (metodo === 'PUT') {
      const b = await leerJson(request);
      await env.DB.prepare('UPDATE telegram_chats SET alertas = ? WHERE chat_id = ?').bind(b.alertas ? 1 : 0, chat.chat_id).run();
      return json({ ok: true });
    }
  }
  throw new HttpError(404, 'Ruta no encontrada');
}

// ---------- Webhook (lo llama Telegram) ----------
// [comando, descripción, grupo del menú]. Telegram solo recibe los dos primeros.
const COMANDOS = [
  ['menu', 'Menú principal', 'Más'],
  ['hoy', 'Ventas de hoy', 'Ventas'],
  ['ayer', 'Ventas de ayer', 'Ventas'],
  ['semana', 'Últimos 7 días', 'Ventas'],
  ['mes', 'Este mes', 'Ventas'],
  ['horas', 'Ventas por hora: hoy contra ayer', 'Ventas'],
  ['ultimas', 'Últimas ventas', 'Ventas'],
  ['ticket', 'Detalle de un ticket: /ticket 123', 'Ventas'],
  ['cancelar', 'Cancelar una venta: /cancelar 123 motivo', 'Ventas'],
  ['top', 'Más vendidos del mes', 'Ventas'],
  ['cajas', 'Cajas abiertas y efectivo', 'Caja'],
  ['cajon', 'Billetes y monedas en cada caja', 'Caja'],
  ['cortes', 'Últimos cortes: faltantes y sobrantes', 'Caja'],
  ['gasto', 'Registrar gasto: /gasto 250 gasolina', 'Caja'],
  ['gastos', 'Gastos del mes por categoría', 'Caja'],
  ['meta', 'Meta del día: /meta o /meta 15000', 'Caja'],
  ['precio', 'Buscar producto: /precio coca', 'Productos'],
  ['cambiar_precio', 'Cambiar precio: /cambiar_precio coca 600ml 21.50', 'Productos'],
  ['entrada', 'Entrada de mercancía: /entrada 7501055300075 24', 'Productos'],
  ['merma', 'Registrar merma: /merma pan blanco 2', 'Productos'],
  ['stock', 'Productos con stock bajo', 'Productos'],
  ['surtir', 'Qué comprar y cuánto (lista de surtido)', 'Productos'],
  ['inventario', 'Valor del inventario', 'Productos'],
  ['cliente', 'Buscar cliente: /cliente juan', 'Clientes'],
  ['deudores', 'Clientes con saldo pendiente', 'Clientes'],
  ['abono', 'Abono a crédito: /abono juan 200', 'Clientes'],
  ['avisos', 'Pendientes de la tienda', 'Más'],
  ['reporte', 'Reporte en Excel: /reporte hoy|semana|mes|productos', 'Más'],
  ['faker', 'Datos de prueba: /faker clientes 50 (o /faker todo)', 'Más'],
  ['simulacion', 'Compras simuladas: /simulacion on|off|ya|borrar', 'Más'],
  ['alertas', 'Prender o apagar alertas', 'Más'],
  ['desvincular', 'Desvincular este chat', 'Más'],
  ['ayuda', 'Qué puedo hacer', 'Más'],
];
const ICONOS_GRUPO = { Ventas: '📊', Caja: '💰', Productos: '📦', Clientes: '👥', 'Más': '⚙️' };

const TECLADO = botonera([
  [['📊 Hoy', '/hoy'], ['⏱ Por hora', '/horas'], ['🗓 Semana', '/semana']],
  [['💰 Cajas', '/cajas'], ['🧾 Últimas', '/ultimas'], ['🔒 Cortes', '/cortes']],
  [['📦 Stock bajo', '/stock'], ['🛒 Qué surtir', '/surtir'], ['🏷 Inventario', '/inventario']],
  [['📒 Deudores', '/deudores'], ['🧾 Gastos', '/gastos'], ['🔔 Avisos', '/avisos']],
  [['📈 Reporte del mes', '/reporte mes'], ['🏆 Top', '/top'], ['🧪 Datos de prueba', '/faker']],
  [['🎲 Compras simuladas', '/simulacion']],
  [['🔕 Alertas on/off', '/alertas']],
]);

// Botones fijos abajo del chat (solo en chats privados). Mandan texto normal que se traduce a comando.
const TECLADO_FIJO = {
  keyboard: [
    [{ text: '📊 Hoy' }, { text: '💰 Cajas' }, { text: '🧾 Últimas' }],
    [{ text: '📦 Stock' }, { text: '🛒 Surtir' }, { text: '🔔 Avisos' }],
    [{ text: '📈 Reporte' }, { text: '🧪 Datos de prueba' }, { text: '☰ Menú' }],
  ],
  resize_keyboard: true, is_persistent: true, input_field_placeholder: 'Busca un producto o escribe un comando',
};

// Palabras sueltas (sin diagonal) que también funcionan como comando.
const PALABRAS = {
  hoy: '/hoy', ayer: '/ayer', semana: '/semana', mes: '/mes', cajas: '/cajas', caja: '/cajas', ultimas: '/ultimas', ventas: '/hoy',
  stock: '/stock', top: '/top', deudores: '/deudores', menu: '/menu', ayuda: '/ayuda', reporte: '/reporte', inventario: '/inventario',
  'datos de prueba': '/faker', faker: '/faker', fake: '/faker', datos: '/faker', alertas: '/alertas', ticket: '/ticket', cliente: '/cliente',
  precio: '/precio', entrada: '/entrada', merma: '/merma', gasto: '/gasto', gaste: '/gasto', 'gasté': '/gasto', 'cambiar precio': '/cambiar_precio', ocultar: '/ocultar',
  horas: '/horas', 'por hora': '/horas', 'cuanto vendi': '/hoy', 'cuanto llevo': '/hoy', 'como vamos': '/hoy', 'como va': '/hoy', 'como vamos hoy': '/hoy',
  avisos: '/avisos', pendientes: '/avisos', cortes: '/cortes', corte: '/cortes', gastos: '/gastos', meta: '/meta',
  surtir: '/surtir', 'que surtir': '/surtir', 'que compro': '/surtir', pedido: '/surtir', 'lista de compras': '/surtir',
  abono: '/abono', abonar: '/abono', cancelar: '/cancelar', 'cancelar venta': '/cancelar',
  cajon: '/cajon', billetes: '/cajon', monedas: '/cajon', cambio: '/cajon', 'hay cambio': '/cajon', efectivo: '/cajon',
};
const CON_ARGUMENTOS = new Set(['/precio', '/ticket', '/cliente', '/entrada', '/merma', '/reporte', '/cambiar_precio', '/faker', '/alertas', '/gasto',
  '/gastos', '/meta', '/surtir', '/abono', '/cancelar']);
const normalizar = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').replace(/^[^\p{L}\p{N}/]+/u, '').trim().toLowerCase();

/** Convierte "📊 Hoy", "hoy", "cambiar precio coca 20" en ['/hoy', args]. */
function traducirPalabras(textoMsg) {
  const n = normalizar(textoMsg);
  const partes = n.split(/\s+/u);
  for (const largo of [3, 2, 1]) {
    const clave = partes.slice(0, largo).join(' ');
    if (PALABRAS[clave]) {
      const total = partes.filter(Boolean).length;
      if (total > largo && !CON_ARGUMENTOS.has(PALABRAS[clave])) return null; // "caja de cerillos" es búsqueda, no /cajas
      const resto = textoMsg.trim().split(/\s+/u).slice(largo + (/^[^\p{L}\p{N}/]/u.test(textoMsg.trim()) && largo ? 1 : 0));
      return [PALABRAS[clave], resto];
    }
  }
  return null;
}

export async function webhookTelegram(env, request, ctx) {
  const tg = await configTelegram(env);
  if (!tg.token || !tg.secreto || !seguroIgual(request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '', tg.secreto)) {
    return new Response('No autorizado', { status: 401 });
  }
  const upd = await request.json().catch(() => null);
  if (!upd) return new Response('ok');
  const origen = new URL(request.url).origin;
  const trabajo = procesarUpdate(env, tg, upd, origen).catch((e) => console.error('Error del bot', e?.stack || e));
  if (ctx?.waitUntil) ctx.waitUntil(trabajo); else await trabajo;
  return new Response('ok');
}

// Cuando el bot pregunta algo ("¿cuántas piezas entran?") y le contestan, la respuesta se convierte en comando.
// El mensaje del bot lleva el id entre paréntesis: "(#12)" producto/venta, "(#C5)" cliente.
const RESPUESTAS = [
  [/^📥/u, (id, t) => `/entrada #${id} ${t}`],
  [/^🗑/u, (id, t) => `/merma #${id} ${t}`],
  [/^🏷/u, (id, t) => `/cambiar_precio #${id} ${t}`],
  [/^💵/u, (id, t) => `/abono #C${id} ${t}`],
  [/^❌/u, (id, t) => `/cancelar ${id} ${t}`],
];
const preguntar = (responder, textoHtml, placeholder) => responder(textoHtml, {
  reply_markup: { force_reply: true, selective: true, input_field_placeholder: placeholder },
});

function textoMenu(usuario, cfg) {
  const grupos = {};
  for (const [c, d, g] of COMANDOS) (grupos[g] ||= []).push(`/${c} — ${escTg(d)}`);
  return `Hola <b>${escTg(usuario.nombre)}</b> (${escTg(usuario.rol)}) 👋\n¿Qué quieres ver de <b>${escTg(cfg.tienda_nombre)}</b>?\n\n`
    + Object.entries(grupos).map(([g, l]) => `${ICONOS_GRUPO[g] || '•'} <b>${escTg(g)}</b>\n${l.join('\n')}`).join('\n\n')
    + '\n\n💡 También puedes escribir sin diagonal: <i>hoy</i>, <i>cuánto vendí</i>, <i>surtir</i>, <i>coca</i>… o pegar un código de barras.';
}

async function procesarUpdate(env, tg, upd, origen = '') {
  let chatId; let textoMsg; let nombre; let q = null;
  if (upd.callback_query) {
    q = upd.callback_query;
    chatId = String(q.message?.chat?.id || q.from.id);
    textoMsg = String(q.data || '');
    nombre = q.from.first_name;
    llamarTelegram(env, tg.token, 'answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
  } else if (upd.message?.text) {
    chatId = String(upd.message.chat.id);
    textoMsg = upd.message.text.trim();
    nombre = upd.message.chat.title || [upd.message.from?.first_name, upd.message.from?.last_name].filter(Boolean).join(' ');
    const previo = upd.message.reply_to_message;
    if (previo?.from?.is_bot && previo.text && !textoMsg.startsWith('/')) {
      const id = /\(#C?(\d+)\)/u.exec(previo.text)?.[1];
      const r = id && RESPUESTAS.find(([re]) => re.test(previo.text));
      if (r) textoMsg = r[1](id, textoMsg.slice(0, 300));
    }
    if (upd.message.chat.type !== 'private') {
      // En grupos solo se responde a comandos explícitos (o a las preguntas del bot).
      if (!textoMsg.startsWith('/')) return;
    }
  } else return;

  // Botones que empiezan con "~" cambian el mismo mensaje en vez de mandar uno nuevo (no llenan el chat).
  let editar = false;
  if (textoMsg.startsWith('~')) { textoMsg = textoMsg.slice(1); editar = !!q?.message; }

  let [cmdBruto, ...args] = textoMsg.split(/\s+/u);
  let cmd = cmdBruto.toLowerCase().replace(/@.*$/u, '');
  const privado = !upd.message || upd.message.chat.type === 'private';
  if (!cmd.startsWith('/') && privado) {
    const t = traducirPalabras(textoMsg);
    if (t) [cmd, args] = t;
  }
  const responder = async (t, extra = {}) => {
    if (editar) {
      editar = false;
      try {
        return await llamarTelegram(env, tg.token, 'editMessageText', {
          chat_id: chatId, message_id: q.message.message_id, text: t.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true,
          ...(extra.reply_markup?.inline_keyboard ? { reply_markup: extra.reply_markup } : {}),
        });
      } catch (e) {
        if (/not modified/iu.test(e.message)) return null;
      }
    }
    return enviar(env, tg.token, chatId, t, extra);
  };

  const vinculo = await env.DB.prepare(
    `SELECT c.*, u.id AS uid, u.nombre AS unombre, u.rol, u.activo FROM telegram_chats c JOIN usuarios u ON u.id = c.usuario_id WHERE c.chat_id = ?`,
  ).bind(chatId).first();

  if (cmd === '/start' && args[0]) return vincular(env, tg, chatId, nombre, args[0], responder);
  // En un grupo cualquiera de sus miembros puede escribirle al bot con el rol de quien lo vinculó,
  // así que ahí solo se consulta: todo lo que cambia datos se hace en el chat privado.
  if (String(chatId).startsWith('-') && (SOLO_PRIVADO.has(cmd) || (cmd === '/gastos' && args.length))) {
    return responder('🔒 Por seguridad, en grupos solo consulto. Para cambiar precios, cancelar ventas, registrar abonos, gastos o inventario, escríbeme por privado.');
  }
  if (!vinculo || !vinculo.activo) {
    return responder('👋 Soy el bot de <b>POS Pro</b>.\n\nEste chat aún no está vinculado. Para vincularlo:\n1. Entra al POS con tu usuario.\n2. Toca <b>Mi cuenta → 📲 Vincular mi Telegram</b> (o el menú <b>Telegram → Vincular mi chat</b>).\n3. Toca <b>Abrir Telegram</b>, o mándame <code>/start</code> y el código de 6 números.');
  }
  const usuario = { id: vinculo.uid, nombre: vinculo.unombre, rol: vinculo.rol };
  const cfg = await leerConfig(env);
  const hoy = fechaLocal(cfg);

  switch (cmd) {
    case '/start': case '/menu': case '/ayuda': case '/help':
      if (privado) {
        await responder(textoMenu(usuario, cfg), { reply_markup: TECLADO_FIJO });
        return responder('Accesos rápidos:', { reply_markup: TECLADO });
      }
      return responder(textoMenu(usuario, cfg), { reply_markup: TECLADO });
    case '/ocultar':
      return responder('Listo, escondí los botones. Mándame /menu para volver a verlos.', { reply_markup: { remove_keyboard: true } });
    case '/hoy': return resumenPeriodo(env, cfg, usuario, responder, hoy, hoy, 'Hoy', '/hoy');
    case '/ayer': return resumenPeriodo(env, cfg, usuario, responder, fechaLocal(cfg, -1), fechaLocal(cfg, -1), 'Ayer', '/ayer');
    case '/semana': return resumenPeriodo(env, cfg, usuario, responder, fechaLocal(cfg, -6), hoy, 'Últimos 7 días', '/semana');
    case '/mes': return resumenPeriodo(env, cfg, usuario, responder, `${hoy.slice(0, 8)}01`, hoy, 'Este mes', '/mes');
    case '/horas': case '/hora': return horas(env, cfg, usuario, responder);
    case '/cajas': return cajas(env, usuario, responder);
    case '/cajon': return cajon(env, usuario, responder);
    case '/cortes': return cortes(env, cfg, usuario, responder);
    case '/ultimas': return ultimas(env, cfg, usuario, responder);
    case '/ticket': return ticket(env, cfg, usuario, responder, args[0], origen);
    case '/cancelar': return cancelar(env, usuario, responder, args);
    case '/pc': return puede(usuario, 'cancelar')
      ? preguntar(responder, `❌ <b>Cancelar venta</b> (#${Number(args[0]) || 0})\n¿Por qué se cancela? Contesta a este mensaje con el motivo.`, 'Motivo de la cancelación')
      : sinPermiso(responder);
    case '/cv_ok': return confirmarCancelacion(env, usuario, responder, args[0], q?.message?.text);
    case '/precio': case '/buscar': return precio(env, cfg, usuario, responder, args.join(' '));
    case '/p': return fichaProducto(env, cfg, usuario, responder, args[0]);
    case '/pf': return preguntarProducto(env, usuario, responder, args[0], args[1]);
    case '/stock': return stock(env, usuario, responder);
    case '/surtir': case '/pedido': return surtir(env, tg, chatId, cfg, usuario, responder, args);
    case '/inventario': return inventario(env, usuario, responder);
    case '/cambiar_precio': case '/cambiarprecio': case '/nuevo_precio': return cambiarPrecio(env, usuario, responder, args);
    case '/cp_ok': return confirmarPrecio(env, usuario, responder, args);
    case '/entrada': return movimientoStock(env, usuario, responder, args, 'entrada');
    case '/merma': return movimientoStock(env, usuario, responder, args, 'merma');
    case '/reporte': return reporte(env, tg, chatId, cfg, usuario, responder, args);
    case '/cliente': case '/clientes': return cliente(env, usuario, responder, args.join(' '));
    case '/abono': case '/abonar': return abono(env, usuario, responder, args);
    case '/pa': return preguntarAbono(env, usuario, responder, args[0]);
    case '/ab_ok': return confirmarAbono(env, usuario, responder, args);
    case '/gasto': return gasto(env, cfg, usuario, responder, args);
    case '/gastos': return args.length ? gasto(env, cfg, usuario, responder, args) : resumenGastos(env, cfg, usuario, responder);
    case '/meta': return meta(env, cfg, usuario, responder, args);
    case '/avisos': return avisos(env, usuario, responder);
    case '/cancelar_accion': return responder('👌 Cancelado, no cambié nada.');
    case '/top': return top(env, cfg, usuario, responder);
    case '/deudores': return deudores(env, usuario, responder);
    case '/faker': case '/fake': case '/datos': return faker(env, tg, chatId, usuario, responder, args);
    case '/simulacion': case '/simular': case '/simulador': return simulacion(env, usuario, responder, args);
    case '/alertas': {
      const nuevo = args[0] ? (/^(on|si|sí|1|prender)$/iu.test(args[0]) ? 1 : 0) : (vinculo.alertas ? 0 : 1);
      await env.DB.prepare('UPDATE telegram_chats SET alertas = ? WHERE chat_id = ?').bind(nuevo, chatId).run();
      return responder(nuevo ? '🔔 Alertas <b>prendidas</b>: te aviso de ventas grandes, cancelaciones, cortes, stock bajo y accesos.' : '🔕 Alertas <b>apagadas</b>. Puedes seguir consultando con los comandos.');
    }
    case '/desvincular':
      await env.DB.prepare('DELETE FROM telegram_chats WHERE chat_id = ?').bind(chatId).run();
      return responder('🔌 Listo, este chat ya no está vinculado al POS.');
    default:
      if (!textoMsg.startsWith('/')) return precio(env, cfg, usuario, responder, textoMsg); // texto libre = buscar producto
      return responder('No conozco ese comando. Manda /menu para ver las opciones.');
  }
}

const SOLO_PRIVADO = new Set([
  '/cancelar', '/pc', '/cv_ok', '/cambiar_precio', '/cambiarprecio', '/nuevo_precio', '/cp_ok', '/pf',
  '/entrada', '/merma', '/abono', '/abonar', '/pa', '/ab_ok', '/gasto', '/meta', '/simulacion', '/simular', '/simulador',
]);

async function vincular(env, tg, chatId, nombre, codigo, responder) {
  const ahora = Math.floor(Date.now() / 1000);
  // Límite de intentos por chat: el código es de 6 números y no debe poder adivinarse probando.
  const claveTg = `tgv:${chatId}`;
  try { await verificarBloqueo(env, [claveTg]); } catch { return responder('⏳ Demasiados intentos. Espera 15 minutos y genera un código nuevo en el POS.'); }
  const c = await env.DB.prepare('SELECT * FROM telegram_codigos WHERE codigo = ? AND expira >= ?').bind(String(codigo).slice(0, 12), ahora).first();
  if (!c) {
    await registrarFallo(env, [[claveTg, LOGIN_MAX]]);
    return responder('❌ Ese código no existe o ya venció. Genera otro en el POS (Mi cuenta → Telegram).');
  }
  const u = await env.DB.prepare('SELECT id, nombre, rol, activo FROM usuarios WHERE id = ?').bind(c.usuario_id).first();
  if (!u?.activo) return responder('❌ El usuario de ese código está desactivado.');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM telegram_codigos WHERE codigo = ?').bind(c.codigo),
    env.DB.prepare(`INSERT INTO telegram_chats (chat_id, usuario_id, nombre) VALUES (?, ?, ?)
      ON CONFLICT(chat_id) DO UPDATE SET usuario_id = excluded.usuario_id, nombre = excluded.nombre`).bind(chatId, u.id, String(nombre || '').slice(0, 80)),
    env.DB.prepare('INSERT INTO auditoria (usuario_id, accion, detalle, ip) VALUES (?, ?, ?, ?)').bind(u.id, 'telegram_vinculado', `chat ${chatId}`, 'telegram'),
  ]);
  await responder(`✅ <b>Vinculado</b> con el usuario <b>${escTg(u.nombre)}</b> (${escTg(u.rol)}).\nDesde aquí puedes consultar ventas, cajas, precios y recibir alertas. Usa los botones de abajo o escribe el nombre de un producto.`,
    { reply_markup: String(chatId).startsWith('-') ? TECLADO : TECLADO_FIJO });
  if (!String(chatId).startsWith('-')) await responder('Accesos rápidos:', { reply_markup: TECLADO });
}

const sinPermiso = (responder) => responder('🔒 Tu usuario del POS no tiene permiso para ver esto.');

async function resumenPeriodo(env, cfg, usuario, responder, desde, hasta, titulo, cmd = '/hoy') {
  if (!puede(usuario, 'reportes')) {
    // Cajeros: solo sus propias ventas del día.
    const hoy = await datosPropios(env, cfg, usuario);
    return responder(`🧾 <b>Tus ventas de hoy</b>\n${hoy.n} tickets · <b>${pesos(hoy.total)}</b>\n🕒 ${ahoraLocal(cfg)}`,
      { reply_markup: botonera([[['🔄 Actualizar', '~/hoy'], ['🧾 Mis últimas', '/ultimas']]]) });
  }
  const d = await datosDashboard(env, desde, hasta);
  const k = d.kpis;
  const flecha = k.variacion === null ? '' : ` (${k.variacion >= 0 ? '📈 +' : '📉 '}${k.variacion}% vs periodo anterior)`;
  return responder(`📊 <b>${escTg(titulo)}</b> · ${escTg(cfg.tienda_nombre)}\n${desde === hasta ? escTg(desde) : `${escTg(desde)} → ${escTg(hasta)}`}\n\n`
    + `Ventas: <b>${pesos(k.ventas)}</b>${flecha}\nTickets: <b>${k.tickets}</b> · Promedio ${pesos(k.promedio)}\n`
    + `Utilidad: <b>${pesos(k.utilidad)}</b> (${k.margen}%)\nDescuentos: ${pesos(k.descuentos)}\n`
    + `${k.gastos ? `Gastos: ${pesos(k.gastos)} · Utilidad neta: <b>${pesos(k.utilidad_neta)}</b>\n` : ''}`
    + `${desde === hasta && Number(cfg.meta_diaria) > 0 ? `${barraMeta(k.ventas, Number(cfg.meta_diaria))}\n` : ''}`
    + `${k.devoluciones ? `Devoluciones: ${pesos(k.devoluciones)} (${k.devoluciones_n})\n` : ''}${k.canceladas ? `Canceladas: ${k.canceladas} (${pesos(k.canceladas_total)})\n` : ''}`
    + `${d.por_metodo.length ? `\n<b>Formas de pago</b>\n${d.por_metodo.map((m) => `• ${escTg(m.metodo)}: ${pesos(m.total)}`).join('\n')}\n` : ''}`
    + `${d.top_productos.length ? `\n<b>Lo más vendido</b>\n${d.top_productos.slice(0, 5).map((p, i) => `${i + 1}. ${escTg(p.nombre)} — ${pesos(p.ventas)}`).join('\n')}\n` : ''}`
    + `${d.por_cajero.length > 1 ? `\n<b>Por cajero</b>\n${d.por_cajero.map((c) => `• ${escTg(c.cajero)}: ${pesos(c.ventas)} (${c.tickets})`).join('\n')}\n` : ''}`
    + `\n🕒 Actualizado ${ahoraLocal(cfg)}`, { reply_markup: navResumen(cmd) });
}

async function datosPropios(env, cfg, usuario) {
  const off = offsetHoras(cfg);
  const ini = new Date(Date.parse(`${fechaLocal(cfg)}T00:00:00Z`) - off * 3600_000).toISOString().replace('T', ' ').slice(0, 19);
  return env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total FROM ventas WHERE usuario_id = ? AND estado != 'cancelada' AND fecha >= ?")
    .bind(usuario.id, ini).first();
}

async function cajas(env, usuario, responder) {
  if (!puede(usuario, 'turnos_todos')) return sinPermiso(responder);
  const { resumenTurno } = await import('./ventas.js');
  const { results } = await env.DB.prepare('SELECT t.*, u.nombre AS usuario FROM turnos t JOIN usuarios u ON u.id = t.usuario_id WHERE t.cerrado IS NULL').all();
  if (!results.length) return responder('💤 No hay cajas abiertas ahorita.');
  const res = await Promise.all(results.map((t) => resumenTurno(env, t)));
  return responder(`💰 <b>Cajas abiertas</b>\n\n${res.map((c) => `<b>${escTg(c.turno.caja)}</b> · ${escTg(c.turno.usuario)}\nVentas ${pesos(c.ventas.total)} (${c.ventas.tickets})\nEfectivo en cajón: <b>${pesos(c.efectivo_esperado)}</b>${c.cajon ? `\n💵 ${pesos(c.cajon.billetes)} en billetes · 🪙 ${pesos(c.cajon.monedas)} en monedas${c.cajon.retiro ? `\n💰 Toca retiro de ${pesos(c.cajon.retiro.monto)}` : ''}` : ''}`).join('\n\n')}`,
    { reply_markup: botonera([[['🗃 Billetes y monedas', '/cajon'], ['🔒 Cortes', '/cortes']]]) });
}

const fmtDenTg = (d) => (Number(d) < 1 ? `${Math.round(Number(d) * 100)}¢` : `$${Number(d).toLocaleString('es-MX')}`);
/** "2×$500 · 3×$200 · 10×$10" ordenado de mayor a menor. */
export function piezasTg(o) {
  return Object.entries(o || {}).filter(([, n]) => Number(n) > 0).sort((a, b) => Number(b[0]) - Number(a[0]))
    .map(([d, n]) => `${n}×${fmtDenTg(d)}`).join(' · ');
}

/** Cajón en vivo por caja: billetes, monedas, poco cambio y retiro sugerido. */
async function cajon(env, usuario, responder) {
  if (!puede(usuario, 'turnos_todos')) return sinPermiso(responder);
  const { resumenTurno } = await import('./ventas.js');
  const { results } = await env.DB.prepare('SELECT t.*, u.nombre AS usuario FROM turnos t JOIN usuarios u ON u.id = t.usuario_id WHERE t.cerrado IS NULL').all();
  if (!results.length) return responder('💤 No hay cajas abiertas ahorita.');
  const res = await Promise.all(results.map((t) => resumenTurno(env, t)));
  const bloque = (c) => {
    const k = c.cajon;
    if (!k) return `<b>${escTg(c.turno.caja)}</b>: ${pesos(c.efectivo_esperado)}`;
    const b = Object.fromEntries(Object.entries(k.piezas).filter(([d]) => Number(d) >= 20));
    const m = Object.fromEntries(Object.entries(k.piezas).filter(([d]) => Number(d) < 20));
    return `🗃 <b>${escTg(c.turno.caja)}</b> · ${escTg(c.turno.usuario || '')}\nEfectivo: <b>${pesos(c.efectivo_esperado)}</b> · precisión ${k.precision}%\n`
      + `💵 Billetes ${pesos(k.billetes)} (${k.n_billetes} pz)${piezasTg(b) ? `\n   ${escTg(piezasTg(b))}` : ''}\n`
      + `🪙 Monedas ${pesos(k.monedas)} (${k.n_monedas} pz)${piezasTg(m) ? `\n   ${escTg(piezasTg(m))}` : ''}`
      + `${k.poco_cambio?.length ? `\n⚠️ Poco cambio: ${escTg(k.poco_cambio.map((p) => `${fmtDenTg(p.valor)} (${p.n})`).join(', '))}` : ''}`
      + `${k.retiro ? `\n💰 Pasó el tope de ${pesos(k.tope)}: retira ${escTg(piezasTg(k.retiro.piezas))} = <b>${pesos(k.retiro.monto)}</b>` : ''}`;
  };
  return responder(`${res.map(bloque).join('\n\n')}\n\n<i>Estimado con el fondo, lo que dio cada cliente, el cambio, entradas y retiros.</i>`, {
    reply_markup: botonera([[['🔄 Actualizar', '~/cajon'], ['💰 Cajas', '/cajas']]]),
  });
}

async function ultimas(env, cfg, usuario, responder) {
  const propias = !puede(usuario, 'ventas_ver');
  const { results } = await env.DB.prepare(
    `SELECT v.id, v.fecha, v.total, v.estado, u.nombre AS cajero FROM ventas v JOIN usuarios u ON u.id = v.usuario_id
      ${propias ? 'WHERE v.usuario_id = ?' : ''} ORDER BY v.id DESC LIMIT 10`,
  ).bind(...(propias ? [usuario.id] : [])).all();
  if (!results.length) return responder('Aún no hay ventas.');
  const botones = results.map((v) => [`${v.estado === 'cancelada' ? '❌' : '🧾'} ${String(v.id).padStart(6, '0')} · ${pesos(v.total)}`, `/ticket ${v.id}`]);
  return responder(`🧾 <b>Últimas ventas</b>\n${results.map((v) => `#${String(v.id).padStart(6, '0')} ${horaLocal(cfg, v.fecha)} · <b>${pesos(v.total)}</b> · ${escTg(v.cajero)}${v.estado !== 'pagada' ? ` · ${escTg(v.estado)}` : ''}`).join('\n')}\n\nToca uno para ver el detalle.`, {
    reply_markup: botonera([...[0, 2, 4, 6, 8].map((i) => botones.slice(i, i + 2)), [['🔄 Actualizar', '~/ultimas']]]),
  });
}

async function ticket(env, cfg, usuario, responder, folio, origen = '') {
  const id = Number(String(folio || '').replace(/\D/gu, ''));
  if (!id) return responder('Escribe el folio, por ejemplo: <code>/ticket 125</code>');
  const { detalleVenta } = await import('./ventas.js');
  let v;
  try { v = await detalleVenta(env, id); } catch { return responder('No encontré ese ticket.'); }
  if (!puede(usuario, 'ventas_ver') && v.usuario_id !== usuario.id) return sinPermiso(responder);
  const filas = [[]];
  if (v.uid && /^https:\/\//u.test(origen)) filas[0].push(['🌐 Ticket digital', { url: `${origen}/t/${v.uid}` }]);
  if (v.estado === 'pagada' && puede(usuario, 'cancelar')) filas[0].push(['❌ Cancelar', `/pc ${v.id}`]);
  return responder(`🧾 <b>Ticket ${v.folio}</b> · ${escTg(v.estado)}\n${horaLocal(cfg, v.fecha)} · ${escTg(v.caja || '')} · ${escTg(v.cajero)}${v.cliente ? `\n👤 ${escTg(v.cliente)}` : ''}\n\n`
    + `${v.items.map((i) => `• ${escTg(i.nombre)} × ${i.cantidad} = ${pesos(i.total)}`).join('\n')}\n\n`
    + `${v.descuento > 0 ? `Descuento: ${pesos(v.descuento)}\n` : ''}<b>Total: ${pesos(v.total)}</b>\n${v.pagos.map((p) => `${escTg(p.metodo)}: ${pesos(p.monto)}`).join(' · ')}${v.cambio > 0 ? `\nCambio: ${pesos(v.cambio)}` : ''}`
    + `${v.estado === 'cancelada' && v.motivo_cancelacion ? `\n❌ Motivo: ${escTg(v.motivo_cancelacion)}` : ''}`, { reply_markup: botonera(filas) });
}

async function precio(env, cfg, usuario, responder, q) {
  q = String(q || '').trim().slice(0, 60);
  if (!q) return responder('Escribe qué buscas, por ejemplo: <code>/precio coca</code> o un código de barras.');
  const like = `%${q.replace(/[%_]/gu, '')}%`;
  const { results } = await env.DB.prepare(
    `SELECT id, nombre, precio, precio_mayoreo, cantidad_mayoreo, stock, unidad, inventariable FROM productos
      WHERE activo = 1 AND (codigo = ? OR sku = ? OR plu = ? OR nombre LIKE ?) ORDER BY (codigo = ?) DESC, nombre LIMIT 8`,
  ).bind(q, q, q, like, q).all();
  if (!results.length) return responder(`No encontré «${escTg(q)}».`);
  if (results.length === 1) return fichaProducto(env, cfg, usuario, responder, results[0].id);
  return responder(`🔎 <b>${escTg(q)}</b> · toca uno para ver su ficha\n${results.map((p) => `• <b>${escTg(p.nombre)}</b>: ${pesos(p.precio)}/${escTg(p.unidad)}`
    + `${p.precio_mayoreo ? ` (mayoreo ${pesos(p.precio_mayoreo)} desde ${p.cantidad_mayoreo})` : ''}${p.inventariable ? ` · stock ${r2(p.stock)}` : ''}`).join('\n')}`, {
    reply_markup: botonera(results.map((p) => [[`${p.nombre.slice(0, 40)} · ${pesos(p.precio)}`, `/p ${p.id}`]])),
  });
}

async function stock(env, usuario, responder) {
  if (!puede(usuario, 'productos') && !puede(usuario, 'inventario')) return sinPermiso(responder);
  const { results } = await env.DB.prepare(
    `SELECT nombre, stock, stock_min, unidad FROM productos WHERE activo = 1 AND inventariable = 1 AND stock <= stock_min ORDER BY (stock - stock_min) LIMIT 30`,
  ).all();
  if (!results.length) return responder('✅ Ningún producto está debajo de su mínimo.');
  return responder(`📦 <b>Stock bajo (${results.length})</b>\n${results.map((p) => `• ${escTg(p.nombre)}: <b>${r2(p.stock)}</b> ${escTg(p.unidad)} (mín. ${r2(p.stock_min)})`).join('\n')}`);
}

async function top(env, cfg, usuario, responder) {
  if (!puede(usuario, 'reportes')) return sinPermiso(responder);
  const d = await datosDashboard(env, `${fechaLocal(cfg).slice(0, 8)}01`, fechaLocal(cfg));
  if (!d.top_productos.length) return responder('Este mes aún no hay ventas.');
  return responder(`🏆 <b>Más vendidos del mes</b>\n${d.top_productos.map((p, i) => `${i + 1}. ${escTg(p.nombre)} — ${r2(p.cantidad)} ${escTg(p.unidad)} · ${pesos(p.ventas)}`).join('\n')}`);
}

async function deudores(env, usuario, responder) {
  if (!puede(usuario, 'clientes_editar')) return sinPermiso(responder);
  const { results } = await env.DB.prepare('SELECT id, nombre, telefono, saldo, limite_credito FROM clientes WHERE saldo > 0 AND activo = 1 ORDER BY saldo DESC LIMIT 25').all();
  if (!results.length) return responder('✅ Nadie te debe.');
  const total = results.reduce((s, c) => s + c.saldo, 0);
  const filas = puede(usuario, 'abonos') ? results.slice(0, 8).map((c) => [[`💵 Abono de ${c.nombre.slice(0, 30)}`, `/pa ${c.id}`]]) : [];
  return responder(`📒 <b>Clientes con saldo</b> · total ${pesos(total)}\n${results.map((c) => `• ${escTg(c.nombre)}: <b>${pesos(c.saldo)}</b> de ${pesos(c.limite_credito)}${c.saldo > c.limite_credito && c.limite_credito > 0 ? ' ⚠️' : ''}`).join('\n')}`,
    { reply_markup: botonera(filas) });
}

const LIMITE_PRECIO = 10_000_000;

function barraMeta(ventas, meta) {
  const pct = Math.min(Math.round(ventas / meta * 100), 999);
  const llenos = Math.min(Math.round(pct / 10), 10);
  return `🎯 Meta ${pesos(meta)}: ${'🟩'.repeat(llenos)}${'⬜'.repeat(10 - llenos)} ${pct}%${pct >= 100 ? ' ¡Lograda! 🎉' : ''}`;
}

const normTxt = (t) => String(t).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

async function gasto(env, cfg, usuario, responder, args) {
  if (!puede(usuario, 'gastos')) return sinPermiso(responder);
  const i = args.findIndex((a) => Number.isFinite(Number(String(a).replace(/^\$/u, '').replace(',', '.'))));
  if (i < 0 || args.length < 2) {
    return responder('Escribe el monto y en qué fue, por ejemplo:\n<code>/gasto 250 gasolina</code>\n<code>/gasto 1800 luz bimestre</code>\n\n'
      + `Categorías: ${categoriasGasto(cfg).map((c) => escTg(c)).join(', ')}`);
  }
  const monto = Number(String(args[i]).replace(/^\$/u, '').replace(',', '.'));
  const resto = args.filter((_, j) => j !== i);
  let metodo = 'efectivo';
  const texto = resto.filter((a) => {
    const n = normTxt(a);
    if (['tarjeta', 'transferencia', 'efectivo'].includes(n)) { metodo = n; return false; }
    return true;
  }).join(' ').trim();
  if (!texto) return responder('¿En qué fue el gasto? Ej: <code>/gasto 250 gasolina</code>');
  const cats = categoriasGasto(cfg);
  const palabras = normTxt(texto).split(/\s+/u);
  const categoria = cats.find((c) => palabras.some((p) => p.length >= 3 && normTxt(c).includes(p))) || (cats.includes('Otros') ? 'Otros' : cats[cats.length - 1]);
  let r;
  try { r = await registrarGasto(env, usuario, { monto, concepto: texto, categoria, metodo }, null, 'telegram'); } catch (e) { return responder(`❌ ${escTg(e.message)}`); }
  const mes = await env.DB.prepare("SELECT COALESCE(SUM(monto),0) AS t FROM gastos WHERE cancelado = 0 AND fecha >= datetime('now', 'start of month')").first();
  return responder(`🧾 Gasto registrado: <b>${pesos(r.gasto.monto)}</b>\n${escTg(r.gasto.categoria)} · ${escTg(r.gasto.concepto)} (${escTg(metodo)})\nGastos del mes: ${pesos(mes.t)}`);
}
const auditarTg = (env, usuario, accion, detalle) => env.DB.prepare('INSERT INTO auditoria (usuario_id, accion, detalle, ip) VALUES (?, ?, ?, ?)')
  .bind(usuario.id, accion, String(detalle).slice(0, 2000), 'telegram');

/** Separa "nombre o código ... NÚMERO" → { ref, numero }. */
function refYNumero(args) {
  if (args.length < 2) return null;
  const numero = Number(String(args[args.length - 1]).replace(',', '.').replace(/^\$/u, ''));
  if (!Number.isFinite(numero)) return null;
  return { ref: args.slice(0, -1).join(' ').trim(), numero };
}

/** Busca un producto por #id, código, SKU, PLU o nombre. Devuelve { p } o { varios }. */
async function resolverProducto(env, ref) {
  ref = String(ref || '').trim().slice(0, 80);
  if (!ref) return {};
  const id = /^#\d+$/u.test(ref) ? Number(ref.slice(1)) : null;
  if (id) return { p: await env.DB.prepare('SELECT * FROM productos WHERE id = ? AND activo = 1').bind(id).first() };
  const exacto = await env.DB.prepare('SELECT * FROM productos WHERE activo = 1 AND (codigo = ? OR sku = ? OR plu = ?) LIMIT 1').bind(ref, ref, ref).first();
  if (exacto) return { p: exacto };
  const { results } = await env.DB.prepare('SELECT * FROM productos WHERE activo = 1 AND nombre LIKE ? ORDER BY length(nombre), nombre LIMIT 6')
    .bind(`%${ref.replace(/[%_]/gu, '')}%`).all();
  if (results.length === 1) return { p: results[0] };
  const igual = results.find((x) => x.nombre.toLowerCase() === ref.toLowerCase());
  if (igual) return { p: igual };
  return { varios: results };
}

/** Responde cuando la búsqueda no da un solo producto: ofrece botones para elegir. */
function elegirProducto(responder, ref, varios, armar) {
  if (!varios?.length) return responder(`No encontré ningún producto con «${escTg(ref)}».`);
  return responder(`Encontré varios con «${escTg(ref)}». ¿Cuál?`, {
    reply_markup: { inline_keyboard: varios.map((x) => [{ text: `${x.nombre.slice(0, 40)} · ${pesos(x.precio)}`, callback_data: armar(x).slice(0, 64) }]) },
  });
}

async function cambiarPrecio(env, usuario, responder, args) {
  if (!puede(usuario, 'cambiar_precio') || !puede(usuario, 'productos')) return sinPermiso(responder);
  const r = refYNumero(args);
  if (!r) return responder('Escribe el producto y el precio nuevo, por ejemplo:\n<code>/cambiar_precio coca 600ml 21.50</code>\n<code>/cambiar_precio 7501055300075 21.50</code>');
  if (!(r.numero > 0 && r.numero < LIMITE_PRECIO)) return responder('El precio debe ser mayor a 0.');
  const { p, varios } = await resolverProducto(env, r.ref);
  if (!p) return elegirProducto(responder, r.ref, varios, (x) => `/cambiar_precio #${x.id} ${r2(r.numero)}`);
  const nuevo = r2(r.numero);
  if (nuevo === r2(p.precio)) return responder(`«${escTg(p.nombre)}» ya cuesta ${pesos(nuevo)}.`);
  const cambio = p.precio ? r2((nuevo - p.precio) / p.precio * 100) : null;
  const aviso = p.costo > 0 && nuevo < p.costo ? `\n⚠️ Queda <b>debajo del costo</b> (${pesos(p.costo)}): perderías ${pesos(p.costo - nuevo)} por pieza.` : '';
  const margen = nuevo > 0 && p.costo > 0 ? `\nMargen nuevo: ${r2((nuevo - p.costo) / nuevo * 100)}%` : '';
  return responder(`🏷 <b>${escTg(p.nombre)}</b>\nPrecio actual: ${pesos(p.precio)}\nPrecio nuevo: <b>${pesos(nuevo)}</b>${cambio === null ? '' : ` (${cambio > 0 ? '+' : ''}${cambio}%)`}${margen}${aviso}\n\n¿Lo cambio?`, {
    reply_markup: { inline_keyboard: [[{ text: '✅ Sí, cambiar', callback_data: `/cp_ok ${p.id} ${nuevo} ${r2(p.precio)}` }, { text: '✖️ No', callback_data: '/cancelar_accion' }]] },
  });
}

async function confirmarPrecio(env, usuario, responder, args) {
  if (!puede(usuario, 'cambiar_precio') || !puede(usuario, 'productos')) return sinPermiso(responder);
  const [id, nuevo, anterior] = args.map(Number);
  if (!(id > 0 && nuevo > 0 && nuevo < LIMITE_PRECIO)) return responder('Ese botón ya no es válido. Vuelve a pedir el cambio.');
  const p = await env.DB.prepare('SELECT id, nombre, precio FROM productos WHERE id = ? AND activo = 1').bind(id).first();
  if (!p) return responder('Ese producto ya no existe.');
  if (Number.isFinite(anterior) && r2(p.precio) !== r2(anterior)) {
    return responder(`⚠️ El precio de «${escTg(p.nombre)}» cambió mientras tanto (ahora ${pesos(p.precio)}). No toqué nada; vuelve a pedirlo si quieres.`);
  }
  await env.DB.batch([
    env.DB.prepare("UPDATE productos SET precio = ?, actualizado = datetime('now') WHERE id = ?").bind(nuevo, id),
    auditarTg(env, usuario, 'producto_precio', `${p.nombre}: ${r2(p.precio)} → ${nuevo} (Telegram)`),
  ]);
  return responder(`✅ Listo: <b>${escTg(p.nombre)}</b> ahora cuesta <b>${pesos(nuevo)}</b> (antes ${pesos(p.precio)}). Ya sale así en todas las cajas.`);
}

async function movimientoStock(env, usuario, responder, args, tipo) {
  if (!puede(usuario, 'inventario')) return sinPermiso(responder);
  const r = refYNumero(args);
  const ej = tipo === 'entrada' ? '/entrada 7501055300075 24' : '/merma pan blanco 2';
  if (!r) return responder(`Escribe el producto y la cantidad, por ejemplo: <code>${ej}</code>`);
  const cant = r3(Math.abs(r.numero));
  if (!(cant > 0 && cant <= 100000)) return responder('La cantidad debe ser mayor a 0 (máximo 100,000).');
  const { p, varios } = await resolverProducto(env, r.ref);
  if (!p) return elegirProducto(responder, r.ref, varios, (x) => `/${tipo} #${x.id} ${cant}`);
  if (!p.inventariable) return responder(`«${escTg(p.nombre)}» no lleva inventario.`);
  if (!esGranel(p.unidad) && !Number.isInteger(cant)) return responder(`«${escTg(p.nombre)}» se maneja en piezas enteras.`);
  const delta = tipo === 'merma' ? -cant : cant;
  const motivo = tipo === 'entrada' ? 'Entrada desde Telegram' : 'Merma desde Telegram';
  const res = await env.DB.batch([
    env.DB.prepare("UPDATE productos SET stock = stock + ?, actualizado = datetime('now') WHERE id = ?").bind(delta, p.id),
    env.DB.prepare(`INSERT INTO kardex (producto_id, tipo, cantidad, stock_final, costo, referencia, usuario_id)
      VALUES (?, ?, ?, (SELECT stock FROM productos WHERE id = ?), ?, ?, ?)`).bind(p.id, tipo, delta, p.id, p.costo, motivo, usuario.id),
    auditarTg(env, usuario, `inventario_${tipo}`, `${p.nombre}: ${delta > 0 ? '+' : ''}${delta} (${motivo})`),
    env.DB.prepare('SELECT stock FROM productos WHERE id = ?').bind(p.id),
  ]);
  const final = res[3].results[0]?.stock ?? p.stock + delta;
  const bajo = p.stock_min > 0 && final <= p.stock_min ? `\n⚠️ Está en o debajo del mínimo (${r2(p.stock_min)}).` : '';
  return responder(`${tipo === 'entrada' ? '📥' : '🗑'} <b>${escTg(p.nombre)}</b>: ${delta > 0 ? '+' : ''}${r2(delta)} ${escTg(p.unidad)}\nExistencia: ${r2(p.stock)} → <b>${r2(final)}</b>${bajo}`,
    { reply_markup: botonera([[['📦 Ver ficha', `/p ${p.id}`]]]) });
}

async function inventario(env, usuario, responder) {
  if (!puede(usuario, 'inventario')) return sinPermiso(responder);
  const f = await env.DB.prepare(`SELECT COUNT(*) AS productos, COALESCE(SUM(CASE WHEN stock > 0 THEN stock * costo END),0) AS costo,
    COALESCE(SUM(CASE WHEN stock > 0 THEN stock * precio END),0) AS venta, SUM(CASE WHEN stock <= stock_min AND stock > 0 THEN 1 ELSE 0 END) AS bajo,
    SUM(CASE WHEN stock <= 0 THEN 1 ELSE 0 END) AS agotados FROM productos WHERE activo = 1 AND inventariable = 1`).first();
  return responder(`🏷 <b>Inventario</b>\nProductos: ${f.productos}\nValor a costo: <b>${pesos(f.costo)}</b>\nValor a precio de venta: ${pesos(f.venta)}\n`
    + `Utilidad potencial: ${pesos(f.venta - f.costo)}\n📦 Stock bajo: ${f.bajo || 0} · ❌ Agotados: ${f.agotados || 0}`);
}

async function cliente(env, usuario, responder, q) {
  if (!puede(usuario, 'clientes_ver')) return sinPermiso(responder);
  q = String(q || '').trim().slice(0, 60);
  if (!q) return responder('Escribe el nombre o teléfono, por ejemplo: <code>/cliente juan</code>');
  const tel = q.replace(/\D/gu, '');
  const { results } = await env.DB.prepare(`SELECT c.*, (SELECT MAX(fecha) FROM ventas v WHERE v.cliente_id = c.id AND v.estado != 'cancelada') AS ultima,
      (SELECT COUNT(*) FROM ventas v WHERE v.cliente_id = c.id AND v.estado != 'cancelada') AS compras,
      (SELECT COALESCE(SUM(total),0) FROM ventas v WHERE v.cliente_id = c.id AND v.estado != 'cancelada') AS gastado
    FROM clientes c WHERE c.activo = 1 AND (c.nombre LIKE ? ${tel.length >= 4 ? 'OR c.telefono LIKE ?' : ''}) ORDER BY c.nombre LIMIT 5`)
    .bind(`%${q.replace(/[%_]/gu, '')}%`, ...(tel.length >= 4 ? [`%${tel}%`] : [])).all();
  if (!results.length) return responder(`No encontré clientes con «${escTg(q)}».`);
  return responder(results.map((c) => `👤 <b>${escTg(c.nombre)}</b>${c.telefono ? ` · 📞 ${escTg(c.telefono)}` : ''}\n`
    + `Compras: ${c.compras} (${pesos(c.gastado)})${c.ultima ? ` · última ${escTg(c.ultima.slice(0, 10))}` : ''}\n`
    + `Puntos: ${r2(c.puntos)}${c.limite_credito > 0 || c.saldo > 0 ? ` · Crédito: debe <b>${pesos(c.saldo)}</b> de ${pesos(c.limite_credito)}` : ''}`).join('\n\n'));
}

const celdaCsv = (v) => {
  let t = String(v ?? '');
  if (/^[=+\-@\t\r]/u.test(t) && !/^-?\d+(\.\d+)?$/u.test(t)) t = `'${t}`;
  return /[",\n;]/u.test(t) ? `"${t.replace(/"/gu, '""')}"` : t;
};
const aCsv = (filas, columnas) => `\uFEFF${[columnas.map((c) => celdaCsv(c[1])).join(','), ...filas.map((f) => columnas.map((c) => celdaCsv(f[c[0]])).join(','))].join('\r\n')}`;

async function reporte(env, tg, chatId, cfg, usuario, responder, args) {
  if (!puede(usuario, 'reportes')) return sinPermiso(responder);
  const a = args.map((x) => normalizar(x));
  const porProducto = a.some((x) => ['productos', 'producto', 'articulos'].includes(x));
  const periodo = a.find((x) => ['hoy', 'ayer', 'semana', 'mes'].includes(x));
  if (!periodo && !porProducto) {
    return responder('📈 <b>¿Qué reporte quieres?</b> Te lo mando en un archivo que abre en Excel.', { reply_markup: { inline_keyboard: [
      [{ text: '🧾 Ventas de hoy', callback_data: '/reporte hoy' }, { text: '🧾 Ventas de la semana', callback_data: '/reporte semana' }],
      [{ text: '🧾 Ventas del mes', callback_data: '/reporte mes' }, { text: '📦 Productos del mes', callback_data: '/reporte productos mes' }],
    ] } });
  }
  const p = periodo || 'mes';
  const hoy = fechaLocal(cfg);
  const [desde, hasta] = { hoy: [hoy, hoy], ayer: [fechaLocal(cfg, -1), fechaLocal(cfg, -1)], semana: [fechaLocal(cfg, -6), hoy], mes: [`${hoy.slice(0, 8)}01`, hoy] }[p];
  const r = rangoUtc(desde, hasta, cfg);
  const off = `${offsetHoras(cfg)} hours`;
  let csv; let nombre; let resumen;
  if (porProducto) {
    const { results } = await env.DB.prepare(`SELECT i.nombre, i.unidad, SUM(i.cantidad) AS cantidad, SUM(i.total) AS ventas,
        SUM(i.costo * i.cantidad) AS costo, SUM(i.total - i.costo * i.cantidad) AS utilidad, COUNT(DISTINCT v.id) AS tickets
      FROM venta_items i JOIN ventas v ON v.id = i.venta_id WHERE v.estado != 'cancelada' AND v.fecha >= ? AND v.fecha < ?
      GROUP BY i.producto_id, i.nombre ORDER BY ventas DESC LIMIT 5000`).bind(r.ini, r.fin).all();
    if (!results.length) return responder(`No hay ventas en ese periodo (${escTg(desde)} → ${escTg(hasta)}).`);
    csv = aCsv(results.map((x) => ({ ...x, cantidad: r3(x.cantidad), ventas: r2(x.ventas), costo: r2(x.costo), utilidad: r2(x.utilidad),
      margen: x.ventas ? r2(x.utilidad / x.ventas * 100) : 0 })),
    [['nombre', 'Producto'], ['unidad', 'Unidad'], ['cantidad', 'Cantidad'], ['tickets', 'Tickets'], ['ventas', 'Ventas'], ['costo', 'Costo'], ['utilidad', 'Utilidad'], ['margen', 'Margen %']]);
    nombre = `productos_${desde}_${hasta}.csv`;
    resumen = `${results.length} productos`;
  } else {
    const { results } = await env.DB.prepare(`SELECT v.id, datetime(v.fecha, ?) AS fecha, v.estado, t.caja, u.nombre AS cajero, c.nombre AS cliente,
        v.articulos, v.subtotal, v.descuento, v.impuestos, v.total, v.costo_total,
        (SELECT group_concat(p.metodo || ':' || p.monto, ' | ') FROM pagos p WHERE p.venta_id = v.id) AS pagos
      FROM ventas v JOIN usuarios u ON u.id = v.usuario_id LEFT JOIN clientes c ON c.id = v.cliente_id LEFT JOIN turnos t ON t.id = v.turno_id
      WHERE v.fecha >= ? AND v.fecha < ? ORDER BY v.id LIMIT 20000`).bind(off, r.ini, r.fin).all();
    if (!results.length) return responder(`No hay ventas en ese periodo (${escTg(desde)} → ${escTg(hasta)}).`);
    csv = aCsv(results.map((x) => ({ ...x, folio: `#${String(x.id).padStart(6, '0')}`, utilidad: r2(x.total - x.costo_total) })),
      [['folio', 'Folio'], ['fecha', 'Fecha'], ['estado', 'Estado'], ['caja', 'Caja'], ['cajero', 'Cajero'], ['cliente', 'Cliente'], ['articulos', 'Artículos'],
        ['subtotal', 'Subtotal'], ['descuento', 'Descuento'], ['impuestos', 'Impuestos'], ['total', 'Total'], ['utilidad', 'Utilidad'], ['pagos', 'Pagos']]);
    nombre = `ventas_${desde}_${hasta}.csv`;
    const validas = results.filter((x) => x.estado !== 'cancelada');
    resumen = `${validas.length} tickets · ${pesos(validas.reduce((s, x) => s + x.total, 0))}`;
  }
  const form = new FormData();
  form.append('chat_id', chatId);
  form.append('caption', `📈 ${porProducto ? 'Ventas por producto' : 'Ventas'} · ${desde === hasta ? desde : `${desde} → ${hasta}`}\n${resumen}`);
  form.append('document', new Blob([csv], { type: 'text/csv' }), nombre);
  await llamarTelegram(env, tg.token, 'sendDocument', form, { multipart: true });
}

// Sinónimos para escribir natural: "fake clientes 50", "faker producto", "/faker todo 10 json"...
const ALIAS_FAKER = {
  cliente: 'clientes', clientes: 'clientes', customers: 'clientes',
  producto: 'productos', productos: 'productos', products: 'productos',
  venta: 'ventas', ventas: 'ventas', sales: 'ventas',
  empleado: 'empleados', empleados: 'empleados', employees: 'empleados',
  proveedor: 'proveedores', proveedores: 'proveedores', suppliers: 'proveedores',
  direccion: 'direcciones', 'dirección': 'direcciones', direcciones: 'direcciones', addresses: 'direcciones',
  tarjeta: 'tarjetas', tarjetas: 'tarjetas', cards: 'tarjetas',
  usuario: 'usuarios', usuarios: 'usuarios', users: 'usuarios',
  todo: 'todo', todos: 'todo', all: 'todo',
};
const ICONOS_FAKER = { clientes: '👥', productos: '📦', ventas: '🧾', empleados: '🧑‍💼', proveedores: '🚚', direcciones: '📍', tarjetas: '💳', usuarios: '🔐' };

async function mandarArchivoFaker(env, tg, chatId, tipo, n, formato) {
  const { semilla, registros } = generarFaker(tipo, n);
  const arch = exportarFaker(registros, tipo, formato);
  const form = new FormData();
  form.append('chat_id', chatId);
  form.append('caption', `${ICONOS_FAKER[tipo] || '🧪'} ${n} ${tipo} de prueba (${formato.toUpperCase()}) · semilla ${semilla}`);
  form.append('document', new Blob([arch.contenido], { type: arch.mime }), `${tipo}_${semilla}.${arch.extension}`);
  await llamarTelegram(env, tg.token, 'sendDocument', form, { multipart: true });
  return registros;
}

async function faker(env, tg, chatId, usuario, responder, args) {
  if (!puede(usuario, 'productos') && !puede(usuario, 'usuarios')) return sinPermiso(responder);
  let tipo = null; let n = null; let formato = 'csv'; let cargar = false;
  for (const a of args.map((x) => x.toLowerCase())) {
    if (['cargar', 'subir', 'meter', 'importar'].includes(a)) { cargar = true; continue; }
    if (ALIAS_FAKER[a]) tipo = ALIAS_FAKER[a];
    else if (/^\d+$/u.test(a)) n = Number(a);
    else if (['csv', 'json', 'sql', 'excel'].includes(a)) formato = a === 'excel' ? 'csv' : a;
    else return responder(`No entendí «${escTg(a)}». Ejemplo: <code>/faker clientes 50 csv</code> o <code>fake productos 20</code>.`);
  }
  if (!tipo) {
    return responder(`🧪 <b>Generador de datos de prueba</b>\nEscribe <code>/faker tipo cantidad formato</code> (o sin diagonal: <code>fake clientes 50</code>).\n\n`
      + `Tipos: ${TIPOS_FAKER.map((t) => `<code>${t.id}</code>`).join(', ')} o <code>todo</code>\nFormatos: <code>csv</code> (Excel, por defecto), <code>json</code>, <code>sql</code> · hasta 5000\nCargar a tu tienda: <code>/faker cargar productos 20</code>\n\nO toca un botón:`, {
      reply_markup: { inline_keyboard: [
        ...[['clientes', 'productos'], ['ventas', 'empleados'], ['proveedores', 'direcciones'], ['usuarios', 'tarjetas']].map((fila) => fila.map((t) => (
          { text: `${ICONOS_FAKER[t]} 50 ${t}`, callback_data: `/faker ${t} 50 csv` }))),
        [{ text: '🗂 Todo (50 de cada uno)', callback_data: '/faker todo 50 csv' }],
      ] },
    });
  }
  if (cargar) {
    if (!puede(usuario, 'config')) return sinPermiso(responder);
    if (!['productos', 'clientes', 'proveedores'].includes(tipo)) return responder('Solo puedo cargar a la tienda <code>productos</code>, <code>clientes</code> o <code>proveedores</code>. Ej: <code>/faker cargar productos 20</code>');
    const cant = n ?? 20;
    if (!(cant >= 1 && cant <= 500)) return responder('Para cargar a la tienda la cantidad va de 1 a 500.');
    const r = await cargarFaker(env, usuario, { tipo, cantidad: cant }, null);
    const d = await r.json();
    return responder(`✅ Cargué <b>${d.insertados}</b> ${escTg(tipo)} de prueba a la tienda${d.insertados < cant ? ` (${cant - d.insertados} ya existían)` : ''}.\nQuedan marcados como «prueba» para que los identifiques.`);
  }
  n = n ?? (tipo === 'todo' ? 50 : 20);
  const max = tipo === 'todo' ? 1000 : 5000;
  if (!(n >= 1 && n <= max)) return responder(`La cantidad va de 1 a ${max}${tipo === 'todo' ? ' cuando pides todo' : ''}.`);
  if (tipo === 'todo') {
    await responder(`⏳ Generando ${n} registros de cada tipo (${TIPOS_FAKER.length} archivos ${formato.toUpperCase()})…`);
    for (const t of TIPOS_FAKER) await mandarArchivoFaker(env, tg, chatId, t.id, n, formato);
    return responder('✅ Listo, ahí van todos. Son datos inventados para pruebas.');
  }
  const registros = await mandarArchivoFaker(env, tg, chatId, tipo, n, formato);
  if (registros.length) {
    const muestra = Object.entries(registros[0]).map(([k, v]) => `${escTg(k)}: ${escTg(v)}`).join('\n');
    await responder(`Primer registro:\n<code>${muestra}</code>`);
  }
}

// ---------- Herramientas 3.1 ----------
const NAV = [['📅 Ayer', '/ayer'], ['📊 Hoy', '/hoy'], ['🗓 Semana', '/semana'], ['📆 Mes', '/mes']];
function navResumen(actual) {
  return botonera([
    NAV.map(([t, d]) => [d === actual ? `· ${t} ·` : t, `~${d}`]),
    [[actual === '/horas' ? '· ⏱ Por hora ·' : '⏱ Por hora', '~/horas'], ['🔄 Actualizar', `~${actual}`]],
  ]);
}
const corto = (n) => (Math.abs(n) >= 1000 ? `$${r2(n / 1000).toLocaleString('es-MX', { maximumFractionDigits: 1 })}k` : `$${Math.round(n)}`);
const tsUtc = (s) => Date.parse(`${s.replace(' ', 'T')}Z`);
const aSqlUtc = (t) => new Date(t).toISOString().replace('T', ' ').slice(0, 19);

async function horas(env, cfg, usuario, responder) {
  if (!puede(usuario, 'reportes')) return sinPermiso(responder);
  const off = `${offsetHoras(cfg)} hours`;
  const rh = rangoUtc(fechaLocal(cfg), fechaLocal(cfg), cfg);
  const ra = rangoUtc(fechaLocal(cfg, -1), fechaLocal(cfg, -1), cfg);
  const porHora = (r) => env.DB.prepare(`SELECT CAST(strftime('%H', datetime(fecha, ?)) AS INTEGER) AS h, SUM(total) AS t, COUNT(*) AS n
    FROM ventas WHERE estado != 'cancelada' AND fecha >= ? AND fecha < ? GROUP BY h`).bind(off, r.ini, r.fin);
  const corte = aSqlUtc(tsUtc(ra.ini) + (Date.now() - tsUtc(rh.ini)));
  const [h, a, ac] = await env.DB.batch([
    porHora(rh), porHora(ra),
    env.DB.prepare("SELECT COALESCE(SUM(total),0) AS t, COUNT(*) AS n FROM ventas WHERE estado != 'cancelada' AND fecha >= ? AND fecha < ?").bind(ra.ini, corte),
  ]);
  const mh = Object.fromEntries(h.results.map((x) => [x.h, x]));
  const ma = Object.fromEntries(a.results.map((x) => [x.h, x]));
  const horasCon = [...new Set([...Object.keys(mh), ...Object.keys(ma)].map(Number))].sort((x, y) => x - y);
  const totalHoy = h.results.reduce((s, x) => s + x.t, 0);
  const ticketsHoy = h.results.reduce((s, x) => s + x.n, 0);
  const pie = `\n🕒 ${ahoraLocal(cfg)}`;
  if (!horasCon.length) return responder(`⏱ <b>Ventas por hora</b>\nNi hoy ni ayer hay ventas todavía.${pie}`, { reply_markup: navResumen('/horas') });
  const max = Math.max(...horasCon.map((x) => Math.max(mh[x]?.t || 0, ma[x]?.t || 0)), 1);
  const barra = (v) => { const n = Math.round(v / max * 10); return '█'.repeat(n) + '░'.repeat(10 - n); };
  const lineas = horasCon.map((x) => `<code>${String(x).padStart(2, '0')}h ${barra(mh[x]?.t || 0)} ${corto(mh[x]?.t || 0).padStart(6)}</code> <i>ayer ${corto(ma[x]?.t || 0)}</i>`);
  const pico = horasCon.reduce((b, x) => ((mh[x]?.t || 0) > (mh[b]?.t || 0) ? x : b), horasCon[0]);
  const ayerHastaAhora = ac.results[0].t;
  const dif = ayerHastaAhora > 0 ? r2((totalHoy - ayerHastaAhora) / ayerHastaAhora * 100) : null;
  return responder(`⏱ <b>Ventas por hora</b> · hoy contra ayer\n\n${lineas.join('\n')}\n\n`
    + `Hoy llevas <b>${pesos(totalHoy)}</b> (${ticketsHoy} tickets)\nAyer a esta hora: ${pesos(ayerHastaAhora)}${dif === null ? '' : ` → ${dif >= 0 ? '📈 +' : '📉 '}${dif}%`}`
    + `${mh[pico] ? `\nHora más fuerte hoy: <b>${String(pico).padStart(2, '0')}:00</b> (${pesos(mh[pico].t)})` : ''}`
    + `${Number(cfg.meta_diaria) > 0 ? `\n${barraMeta(totalHoy, Number(cfg.meta_diaria))}` : ''}${pie}`, { reply_markup: navResumen('/horas') });
}

async function fichaProducto(env, cfg, usuario, responder, idTxt) {
  const id = Number(String(idTxt || '').replace(/\D/gu, ''));
  const p = id ? await env.DB.prepare(`SELECT p.*, c.nombre AS categoria FROM productos p LEFT JOIN categorias c ON c.id = p.categoria_id
    WHERE p.id = ? AND p.activo = 1`).bind(id).first() : null;
  if (!p) return responder('Ese producto ya no existe.');
  const v = await env.DB.prepare(`SELECT COALESCE(SUM(i.cantidad),0) AS cant, COALESCE(SUM(i.total),0) AS ventas, MAX(v.fecha) AS ultima
    FROM venta_items i JOIN ventas v ON v.id = i.venta_id WHERE i.producto_id = ? AND v.estado != 'cancelada' AND v.fecha >= datetime('now', '-30 days')`).bind(id).first();
  const verCosto = puede(usuario, 'productos') || puede(usuario, 'reportes');
  const diario = v.cant / 30;
  const dias = p.inventariable && diario > 0 ? Math.floor(Math.max(p.stock, 0) / diario) : null;
  const l = [`${escTg(p.emoji || '📦')} <b>${escTg(p.nombre)}</b>${p.categoria ? ` · ${escTg(p.categoria)}` : ''}`,
    `${p.codigo ? `<code>${escTg(p.codigo)}</code>` : ''}${p.sku ? ` · SKU ${escTg(p.sku)}` : ''}`.trim(), '',
    `💲 Precio: <b>${pesos(p.precio)}</b>/${escTg(p.unidad)}${p.precio_mayoreo ? ` · mayoreo ${pesos(p.precio_mayoreo)} desde ${r2(p.cantidad_mayoreo)}` : ''}`];
  if (verCosto && p.costo > 0) l.push(`Costo ${pesos(p.costo)} · margen <b>${p.precio ? r2((p.precio - p.costo) / p.precio * 100) : 0}%</b>`);
  if (p.inventariable) {
    l.push(`${p.stock <= 0 ? '❌' : p.stock <= p.stock_min ? '⚠️' : '✅'} Existencia: <b>${r2(p.stock)}</b> ${escTg(p.unidad)}${p.stock_min > 0 ? ` (mín. ${r2(p.stock_min)})` : ''}`);
  } else l.push('Sin control de inventario');
  l.push(`\n📈 Últimos 30 días: ${r2(v.cant)} ${escTg(p.unidad)}${verCosto ? ` · ${pesos(v.ventas)}` : ''}`);
  if (dias !== null) l.push(`${dias <= 3 ? '🔴' : dias <= 7 ? '🟡' : '🟢'} Alcanza para ~<b>${dias} día${dias === 1 ? '' : 's'}</b> al ritmo actual`);
  if (v.ultima) l.push(`Última venta: ${horaLocal(cfg, v.ultima)}`);
  const filas = [];
  const fila1 = [];
  if (puede(usuario, 'cambiar_precio') && puede(usuario, 'productos')) fila1.push(['🏷 Cambiar precio', `/pf precio ${p.id}`]);
  if (puede(usuario, 'inventario') && p.inventariable) fila1.push(['📥 Entrada', `/pf entrada ${p.id}`], ['🗑 Merma', `/pf merma ${p.id}`]);
  filas.push(fila1, [['🔄 Actualizar', `~/p ${p.id}`]]);
  return responder(l.filter((x) => x !== undefined).join('\n'), { reply_markup: botonera(filas) });
}

async function preguntarProducto(env, usuario, responder, accion, idTxt) {
  const p = await env.DB.prepare('SELECT id, nombre, precio, stock, unidad FROM productos WHERE id = ? AND activo = 1').bind(Number(idTxt) || 0).first();
  if (!p) return responder('Ese producto ya no existe.');
  const nombre = `${escTg(p.nombre)} (#${p.id})`;
  if (accion === 'precio') {
    if (!puede(usuario, 'cambiar_precio') || !puede(usuario, 'productos')) return sinPermiso(responder);
    return preguntar(responder, `🏷 <b>Precio nuevo</b> para ${nombre}\nHoy cuesta ${pesos(p.precio)}. Contesta a este mensaje con el precio nuevo.`, 'Ej. 21.50');
  }
  if (!puede(usuario, 'inventario')) return sinPermiso(responder);
  if (accion === 'entrada') return preguntar(responder, `📥 <b>Entrada de mercancía</b> · ${nombre}\nHay ${r2(p.stock)} ${escTg(p.unidad)}. ¿Cuántas entran? Contesta a este mensaje.`, 'Cantidad que llegó');
  if (accion === 'merma') return preguntar(responder, `🗑 <b>Merma</b> · ${nombre}\nHay ${r2(p.stock)} ${escTg(p.unidad)}. ¿Cuántas se echaron a perder? Contesta a este mensaje.`, 'Cantidad perdida');
  return responder('No entendí qué quieres hacer con ese producto.');
}

async function cortes(env, cfg, usuario, responder) {
  if (!puede(usuario, 'turnos_todos')) return sinPermiso(responder);
  const [lista, mes] = await env.DB.batch([
    env.DB.prepare(`SELECT t.id, t.caja, t.abierto, t.cerrado, t.esperado, t.contado, t.diferencia, u.nombre AS usuario
      FROM turnos t JOIN usuarios u ON u.id = t.usuario_id WHERE t.cerrado IS NOT NULL ORDER BY t.cerrado DESC LIMIT 8`),
    env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN diferencia < -0.009 THEN -diferencia END),0) AS faltante,
      COALESCE(SUM(CASE WHEN diferencia > 0.009 THEN diferencia END),0) AS sobrante FROM turnos WHERE cerrado >= datetime('now', 'start of month')`),
  ]);
  if (!lista.results.length) return responder('Todavía no hay cortes de caja.');
  const m = mes.results[0];
  const fila = (t) => {
    const d = Number(t.diferencia) || 0;
    const estado = Math.abs(d) < 0.01 ? '✅ cuadró' : `${d > 0 ? '🔵 sobró' : '🔴 faltó'} <b>${pesos(Math.abs(d))}</b>`;
    return `<b>${escTg(t.caja)}</b> · ${escTg(t.usuario)} · ${horaLocal(cfg, t.cerrado)}\nContado ${pesos(t.contado)} de ${pesos(t.esperado)} · ${estado}`;
  };
  return responder(`🔒 <b>Últimos cortes</b>\n\n${lista.results.map(fila).join('\n\n')}\n\n<b>Este mes</b> (${m.n} cortes): `
    + `faltantes ${pesos(m.faltante)} · sobrantes ${pesos(m.sobrante)}`, { reply_markup: botonera([[['🔄 Actualizar', '~/cortes'], ['💰 Cajas abiertas', '/cajas']]]) });
}

async function resumenGastos(env, cfg, usuario, responder) {
  if (!puede(usuario, 'gastos')) return sinPermiso(responder);
  const hoy = fechaLocal(cfg);
  const r = rangoUtc(`${hoy.slice(0, 8)}01`, hoy, cfg);
  const [cats, ult] = await env.DB.batch([
    env.DB.prepare('SELECT categoria, SUM(monto) AS t, COUNT(*) AS n FROM gastos WHERE cancelado = 0 AND fecha >= ? AND fecha < ? GROUP BY categoria ORDER BY t DESC').bind(r.ini, r.fin),
    env.DB.prepare('SELECT fecha, categoria, concepto, monto, metodo FROM gastos WHERE cancelado = 0 ORDER BY id DESC LIMIT 5'),
  ]);
  const total = cats.results.reduce((s, x) => s + x.t, 0);
  let neta = '';
  if (puede(usuario, 'reportes')) {
    const k = (await datosDashboard(env, `${hoy.slice(0, 8)}01`, hoy)).kpis;
    neta = `\nVentas ${pesos(k.ventas)} · utilidad bruta ${pesos(k.utilidad)}\n<b>Utilidad neta del mes: ${pesos(k.utilidad_neta)}</b>`;
  }
  if (!cats.results.length) return responder(`🧾 <b>Gastos del mes</b>\nNo hay gastos registrados este mes.${neta}\n\nRegistra uno: <code>/gasto 250 gasolina</code>`);
  return responder(`🧾 <b>Gastos del mes</b> · ${pesos(total)}\n${cats.results.map((c) => `• ${escTg(c.categoria)}: <b>${pesos(c.t)}</b>${c.n > 1 ? ` (${c.n})` : ''} · ${r2(c.t / total * 100)}%`).join('\n')}${neta}`
    + `\n\n<b>Últimos</b>\n${ult.results.map((g) => `${horaLocal(cfg, g.fecha)} · ${pesos(g.monto)} · ${escTg(g.concepto)} (${escTg(g.metodo)})`).join('\n')}`
    + '\n\nRegistra otro: <code>/gasto 250 gasolina</code>', { reply_markup: botonera([[['🔄 Actualizar', '~/gastos']]]) });
}

async function meta(env, cfg, usuario, responder, args) {
  if (args[0] !== undefined) {
    if (!puede(usuario, 'config')) return sinPermiso(responder);
    let valor;
    try { valor = validarConfig('meta_diaria', String(args[0]).replace(/[$,]/gu, '')); } catch (e) { return responder(`❌ ${escTg(e.message)}`); }
    await env.DB.batch([
      env.DB.prepare("INSERT INTO config (clave, valor) VALUES ('meta_diaria', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor").bind(String(valor)),
      auditarTg(env, usuario, 'config', `meta_diaria = ${valor} (Telegram)`),
    ]);
    cfg = { ...cfg, meta_diaria: String(valor) };
    if (!(Number(valor) > 0)) return responder('🎯 Meta diaria <b>quitada</b>. Ponla otra vez con <code>/meta 15000</code>.');
  }
  const m = Number(cfg.meta_diaria) || 0;
  if (!(m > 0)) return responder('🎯 Aún no tienes meta diaria.\nPonla con <code>/meta 15000</code> y te digo cómo vas en /hoy, /horas y el cierre del día.');
  if (!puede(usuario, 'reportes')) return responder(`🎯 La meta de hoy es <b>${pesos(m)}</b>.`);
  const k = (await datosDashboard(env, fechaLocal(cfg), fechaLocal(cfg))).kpis;
  const falta = m - k.ventas;
  return responder(`🎯 <b>Meta del día</b>${args[0] !== undefined ? ' actualizada' : ''}\n${barraMeta(k.ventas, m)}\nLlevas ${pesos(k.ventas)} de ${pesos(m)}`
    + `${falta > 0 ? `\nFaltan <b>${pesos(falta)}</b>${k.promedio > 0 ? ` (~${Math.ceil(falta / k.promedio)} tickets de ${pesos(k.promedio)})` : ''}` : '\n¡Ya la lograste! 🎉'}`,
  { reply_markup: botonera([[['🔄 Actualizar', '~/meta'], ['⏱ Por hora', '/horas']]]) });
}

const hora = (iso) => (!iso ? '—' : Date.parse(iso) <= Date.now() + 60_000 ? 'en unos minutos' : new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' }));

async function simulacion(env, usuario, responder, args) {
  if (!puede(usuario, 'reportes')) return sinPermiso(responder);
  const accion = String(args[0] || '').toLowerCase();
  let nota = '';
  if (accion) {
    if (!puede(usuario, 'config')) return responder('🔒 Solo un administrador puede cambiar la simulación.');
    if (/^(on|si|sí|prender|activar|1)$/u.test(accion) || /^(off|no|apagar|pausar|0)$/u.test(accion)) {
      const on = /^(on|si|sí|prender|activar|1)$/u.test(accion);
      await guardarConfig(env, { sim_activa: on ? '1' : '0' });
      await auditar(env, usuario, 'config', `sim_activa=${on ? 1 : 0} (Telegram)`, null);
      nota = on ? '▶️ Simulación <b>prendida</b>.\n\n' : '⏸ Simulación <b>pausada</b>: ya no se crean ventas de prueba.\n\n';
    } else if (['ya', 'ahora', 'una'].includes(accion)) {
      const r = await simularAhora(env, 'ambas');
      nota = `🧪 Listo, simulé ${r.length} compra${r.length === 1 ? '' : 's'}: ${r.map((x) => (x.tienda === 'pos' ? `folio ${escTg(x.folio)}` : `orden #${escTg(x.codigo)}`) + ` ${pesos(x.total)}`).join(' · ')}\n\n`;
    } else if (accion === 'borrar') {
      const e = await estadoSimulacion(env);
      return responder(`🗑 ¿Borro <b>${e.simuladas.pos.n}</b> ventas simuladas del POS y <b>${e.simuladas.rest.n}</b> órdenes simuladas del restaurante?\nLas ventas reales no se tocan y se regresa la existencia.`, {
        reply_markup: botonera([[['🗑 Sí, borrar', '~/simulacion borrar_ok'], ['Cancelar', '~/cancelar_accion']]]),
      });
    } else if (accion === 'borrar_ok') {
      const b = await borrarSimuladas(env, usuario, null);
      nota = `🗑 Borré ${b.pos} ventas y ${b.rest} órdenes simuladas.\n\n`;
    }
  }
  const e = await estadoSimulacion(env);
  const texto = `${nota}🧪 <b>Simulación de compras</b>: ${e.activa ? (e.en_horario ? '🟢 prendida' : '🟡 prendida (fuera de horario)') : '⏸ pausada'}\n`
    + `Horario: ${escTg(e.horario)} · cada ${escTg(e.cada)}\n`
    + `${e.activa && e.proxima.pos ? `Próxima en la tienda: ${hora(e.proxima.pos)}\n` : ''}`
    + `${e.activa && e.proxima.rest ? `Próxima en el restaurante: ${hora(e.proxima.rest)}\n` : ''}`
    + `\nSimuladas guardadas:\n🏪 Tienda: ${e.simuladas.pos.n} · ${pesos(e.simuladas.pos.total)}\n🍔 Restaurante: ${e.restaurante_conectado ? `${e.simuladas.rest.n} · ${pesos(e.simuladas.rest.total)}` : 'no conectado'}`;
  const botones = puede(usuario, 'config')
    ? [[e.activa ? ['⏸ Pausar', '~/simulacion off'] : ['▶️ Prender', '~/simulacion on'], ['🧪 Simular una ya', '~/simulacion ya']], [['🗑 Borrar simuladas', '~/simulacion borrar'], ['🔄 Actualizar', '~/simulacion']]]
    : [[['🔄 Actualizar', '~/simulacion']]];
  return responder(texto, { reply_markup: botonera(botones) });
}

async function avisos(env, usuario, responder) {
  const lista = await calcularAvisos(env, usuario);
  if (!lista.length) return responder('✅ <b>Todo en orden</b>: no hay pendientes en la tienda.', { reply_markup: botonera([[['🔄 Revisar otra vez', '~/avisos']]]) });
  const accion = { agotados: ['🛒 Qué surtir', '/surtir'], bajo: ['📦 Stock bajo', '/stock'], credito: ['📒 Deudores', '/deudores'] };
  const marca = { alto: '🔴', medio: '🟡', info: '🔵' };
  const botones = [];
  for (const a of lista) {
    const b = accion[a.id] || (a.id.startsWith('caja-') ? ['💰 Ver cajas', '/cajas'] : null);
    if (b && !botones.some((x) => x[1] === b[1])) botones.push(b);
  }
  return responder(`🔔 <b>Avisos</b> (${lista.length})\n\n${lista.map((a) => `${marca[a.nivel] || '•'} ${a.icono} <b>${escTg(a.titulo)}</b>\n${escTg(a.detalle)}`).join('\n\n')}`, {
    reply_markup: botonera([...[0, 2].map((i) => botones.slice(i, i + 2)), [['🔄 Actualizar', '~/avisos']]]),
  });
}

async function surtir(env, tg, chatId, cfg, usuario, responder, args) {
  if (!puede(usuario, 'inventario') && !puede(usuario, 'productos')) return sinPermiso(responder);
  const { results } = await env.DB.prepare(`SELECT p.id, p.nombre, p.codigo, p.unidad, p.stock, p.stock_min, p.stock_max, p.costo, pr.nombre AS proveedor,
      COALESCE(s.cant, 0) AS vendido
    FROM productos p LEFT JOIN proveedores pr ON pr.id = p.proveedor_id
    LEFT JOIN (SELECT i.producto_id, SUM(i.cantidad) AS cant FROM venta_items i JOIN ventas v ON v.id = i.venta_id
      WHERE v.estado != 'cancelada' AND v.fecha >= datetime('now', '-30 days') GROUP BY i.producto_id) s ON s.producto_id = p.id
    WHERE p.activo = 1 AND p.inventariable = 1 AND (p.stock <= p.stock_min OR (s.cant > 0 AND p.stock < s.cant / 30.0 * 7))
    ORDER BY p.stock <= 0 DESC, (p.stock - p.stock_min) LIMIT 300`).all();
  if (!results.length) return responder('✅ No hace falta surtir nada: todo está arriba del mínimo y alcanza para más de una semana.');
  const lista = results.map((p) => {
    const diario = p.vendido / 30;
    const objetivo = Math.max(p.stock_max || 0, p.stock_min * 2, diario * 14, 1);
    let pedir = Math.max(objetivo - Math.max(p.stock, 0), 0);
    pedir = esGranel(p.unidad) ? r2(pedir) : Math.ceil(pedir);
    return { ...p, pedir, dias: diario > 0 ? Math.floor(Math.max(p.stock, 0) / diario) : null, costo_total: r2(pedir * p.costo) };
  }).filter((p) => p.pedir > 0);
  const total = lista.reduce((s, p) => s + p.costo_total, 0);
  if (args.some((a) => /^(csv|excel|archivo)$/iu.test(a))) {
    const csv = aCsv(lista, [['nombre', 'Producto'], ['codigo', 'Código'], ['proveedor', 'Proveedor'], ['unidad', 'Unidad'], ['stock', 'Existencia'],
      ['stock_min', 'Mínimo'], ['vendido', 'Vendido 30 días'], ['pedir', 'Pedir'], ['costo', 'Costo unitario'], ['costo_total', 'Costo total']]);
    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', `🛒 Lista de surtido · ${lista.length} productos · ${pesos(total)} aprox.`);
    form.append('document', new Blob([csv], { type: 'text/csv' }), `surtido_${fechaLocal(cfg)}.csv`);
    await llamarTelegram(env, tg.token, 'sendDocument', form, { multipart: true });
    return;
  }
  const verCosto = puede(usuario, 'productos') || puede(usuario, 'reportes');
  const icono = (p) => (p.stock <= 0 ? '❌' : p.dias !== null && p.dias <= 3 ? '🔴' : '🟡');
  return responder(`🛒 <b>Qué surtir</b> · ${lista.length} producto${lista.length === 1 ? '' : 's'}${verCosto ? ` · ~${pesos(total)}` : ''}\n`
    + '<i>Para 2 semanas según lo que vendiste los últimos 30 días.</i>\n\n'
    + `${lista.slice(0, 25).map((p) => `${icono(p)} ${escTg(p.nombre)}: pide <b>${r2(p.pedir)}</b> ${escTg(p.unidad)} · hay ${r2(p.stock)}${p.dias !== null && p.stock > 0 ? ` (~${p.dias} d)` : ''}`).join('\n')}`
    + `${lista.length > 25 ? `\n… y ${lista.length - 25} más en el archivo` : ''}`, {
    reply_markup: botonera([[['📄 Lista en Excel', '/surtir csv'], ['🔄 Actualizar', '~/surtir']]]),
  });
}

async function resolverCliente(env, ref) {
  ref = String(ref || '').trim().slice(0, 60);
  const id = /^#c?\d+$/iu.test(ref) ? Number(ref.replace(/\D/gu, '')) : null;
  if (id) return { c: await env.DB.prepare('SELECT * FROM clientes WHERE id = ? AND activo = 1').bind(id).first() };
  const tel = ref.replace(/\D/gu, '');
  const { results } = await env.DB.prepare(`SELECT * FROM clientes WHERE activo = 1 AND (nombre LIKE ? ${tel.length >= 4 ? 'OR telefono LIKE ?' : ''})
    ORDER BY saldo > 0 DESC, length(nombre) LIMIT 6`).bind(`%${ref.replace(/[%_]/gu, '')}%`, ...(tel.length >= 4 ? [`%${tel}%`] : [])).all();
  if (results.length === 1) return { c: results[0] };
  const conSaldo = results.filter((x) => x.saldo > 0);
  if (conSaldo.length === 1) return { c: conSaldo[0] };
  return { varios: results };
}

async function abono(env, usuario, responder, args) {
  if (!puede(usuario, 'abonos')) return sinPermiso(responder);
  let metodo = 'efectivo';
  const resto = args.filter((a) => {
    const n = normTxt(a);
    if (['tarjeta', 'transferencia', 'efectivo'].includes(n)) { metodo = n; return false; }
    return true;
  });
  const r = refYNumero(resto);
  if (!r || !r.ref) return responder('Escribe el cliente y el monto, por ejemplo:\n<code>/abono juan 200</code>\n<code>/abono 5512345678 150 transferencia</code>\n\nO toca 💵 en /deudores.');
  const monto = r2(r.numero);
  if (!(monto > 0)) return responder('El monto debe ser mayor a 0.');
  const { c, varios } = await resolverCliente(env, r.ref);
  if (!c) {
    if (!varios?.length) return responder(`No encontré clientes con «${escTg(r.ref)}».`);
    return responder(`Encontré varios con «${escTg(r.ref)}». ¿A quién le abono ${pesos(monto)}?`, {
      reply_markup: botonera(varios.map((x) => [[`${x.nombre.slice(0, 36)} · debe ${pesos(x.saldo)}`, `/abono #C${x.id} ${monto} ${metodo}`]])),
    });
  }
  if (!(c.saldo > 0)) return responder(`✅ ${escTg(c.nombre)} no debe nada.`);
  if (monto > c.saldo + 0.009) return responder(`${escTg(c.nombre)} solo debe <b>${pesos(c.saldo)}</b>. ¿Abono todo?`, {
    reply_markup: botonera([[[`✅ Abonar ${pesos(c.saldo)}`, `/abono #C${c.id} ${r2(c.saldo)} ${metodo}`], ['✖️ No', '/cancelar_accion']]]),
  });
  return responder(`💵 <b>Abono de ${escTg(c.nombre)}</b>\nDebe ${pesos(c.saldo)} · abona <b>${pesos(monto)}</b> en ${escTg(metodo)}\nQueda debiendo ${pesos(c.saldo - monto)}\n\n¿Lo registro?`, {
    reply_markup: botonera([[['✅ Sí, registrar', `/ab_ok ${c.id} ${monto} ${metodo} ${r2(c.saldo)}`], ['✖️ No', '/cancelar_accion']]]),
  });
}

async function preguntarAbono(env, usuario, responder, idTxt) {
  if (!puede(usuario, 'abonos')) return sinPermiso(responder);
  const c = await env.DB.prepare('SELECT id, nombre, saldo FROM clientes WHERE id = ? AND activo = 1').bind(Number(String(idTxt).replace(/\D/gu, '')) || 0).first();
  if (!c) return responder('Ese cliente ya no existe.');
  return preguntar(responder, `💵 <b>Abono</b> de ${escTg(c.nombre)} (#C${c.id})\nDebe ${pesos(c.saldo)}. ¿Cuánto abona? Contesta a este mensaje (puedes agregar <i>tarjeta</i> o <i>transferencia</i>).`, 'Monto del abono');
}

async function confirmarAbono(env, usuario, responder, args) {
  if (!puede(usuario, 'abonos')) return sinPermiso(responder);
  const [id, monto] = args.map(Number);
  const metodo = ['efectivo', 'tarjeta', 'transferencia'].includes(args[2]) ? args[2] : 'efectivo';
  const anterior = Number(args[3]);
  if (!(id > 0 && monto > 0)) return responder('Ese botón ya no es válido. Vuelve a pedir el abono.');
  const c = await env.DB.prepare('SELECT nombre, saldo FROM clientes WHERE id = ?').bind(id).first();
  if (!c) return responder('Ese cliente ya no existe.');
  if (Number.isFinite(anterior) && r2(c.saldo) !== r2(anterior)) {
    return responder(`⚠️ El saldo de ${escTg(c.nombre)} cambió mientras tanto (ahora debe ${pesos(c.saldo)}). No registré nada; vuelve a pedirlo.`);
  }
  let r;
  try { r = await aplicarAbono(env, usuario, id, { monto, metodo }, null); } catch (e) { return responder(`❌ ${escTg(e.message)}`); }
  return responder(`✅ Abono registrado: <b>${pesos(monto)}</b> de ${escTg(r.nombre)} (${escTg(metodo)}${r.caja_abono && metodo === 'efectivo' ? ` · entró a ${escTg(r.caja_abono)}` : ''})\n`
    + `${r.saldo > 0 ? `Ahora debe <b>${pesos(r.saldo)}</b>` : '🎉 Ya no debe nada'}`);
}

async function cancelar(env, usuario, responder, args) {
  if (!puede(usuario, 'cancelar')) return sinPermiso(responder);
  const id = Number(String(args[0] || '').replace(/\D/gu, ''));
  const motivo = args.slice(1).join(' ').trim().slice(0, 200);
  if (!id) return responder('Escribe el folio y el motivo, por ejemplo:\n<code>/cancelar 125 el cliente se arrepintió</code>');
  const { detalleVenta } = await import('./ventas.js');
  let v;
  try { v = await detalleVenta(env, id); } catch { return responder('No encontré ese ticket.'); }
  if (v.estado !== 'pagada') return responder(`El ticket ${v.folio} está <b>${escTg(v.estado)}</b>: solo se cancelan ventas pagadas sin devoluciones.`);
  if (!motivo) return preguntar(responder, `❌ <b>Cancelar venta</b> (#${v.id})\nTicket ${v.folio} por ${pesos(v.total)}. ¿Por qué se cancela? Contesta a este mensaje con el motivo.`, 'Motivo de la cancelación');
  return responder(`❌ <b>¿Cancelo el ticket ${v.folio}?</b>\n${pesos(v.total)} · ${escTg(v.cajero)}${v.cliente ? ` · ${escTg(v.cliente)}` : ''}\n`
    + `${v.items.slice(0, 6).map((i) => `• ${escTg(i.nombre)} × ${i.cantidad}`).join('\n')}${v.items.length > 6 ? `\n… y ${v.items.length - 6} más` : ''}\n`
    + `Motivo: ${escTg(motivo)}\n\nRegresa los productos al inventario.`, {
    reply_markup: botonera([[['✅ Sí, cancelar', `/cv_ok ${v.id}`], ['✖️ No', '/cancelar_accion']]]),
  });
}

async function confirmarCancelacion(env, usuario, responder, idTxt, textoConfirmacion) {
  if (!puede(usuario, 'cancelar')) return sinPermiso(responder);
  const id = Number(idTxt) || 0;
  const motivo = /\nMotivo: (.+)/u.exec(String(textoConfirmacion || ''))?.[1]?.trim();
  if (!id || !motivo) return responder('Ese botón ya no es válido. Vuelve a pedirlo con <code>/cancelar FOLIO motivo</code>.');
  const { cancelarVenta } = await import('./ventas.js');
  let v;
  try { v = await cancelarVenta(env, usuario, id, { motivo: `${motivo} (Telegram)` }, null); } catch (e) { return responder(`❌ ${escTg(e.message)}`); }
  await notificar(env, `❌ <b>Venta cancelada ${escTg(v.folio)}</b>\n${escTg(`$${v.total}`)} · por ${escTg(usuario.nombre)} desde Telegram\nMotivo: ${escTg(motivo)}`, { tipo: 'cancelacion' });
  return responder(`✅ Ticket <b>${v.folio}</b> cancelado (${pesos(v.total)}). Los productos regresaron al inventario.`);
}

// ---------- Resumen diario (cron) ----------
export async function cronTelegram(env) {
  const tg = await configTelegram(env);
  if (!tg.token) return;
  const cfg = await leerConfig(env);
  if (cfg.tg_resumen_diario === '0') return;
  const horaLocal = new Date(Date.now() + offsetHoras(cfg) * 3600_000).getUTCHours();
  const objetivo = Number(cfg.tg_hora_resumen ?? 22);
  const hoy = fechaLocal(cfg);
  if (horaLocal !== objetivo) return;
  const ya = await env.DB.prepare("SELECT valor FROM config WHERE clave = 'tg_ultimo_resumen'").first();
  if (ya?.valor === hoy) return;
  await guardarConfig(env, { tg_ultimo_resumen: hoy });
  const d = await datosDashboard(env, hoy, hoy);
  const k = d.kpis;
  const abiertas = await env.DB.prepare('SELECT caja FROM turnos WHERE cerrado IS NULL').all();
  const metaDia = Number(cfg.meta_diaria) || 0;
  await notificar(env, `🌙 <b>Cierre del día · ${escTg(cfg.tienda_nombre)}</b>\n${escTg(hoy)}\n\n`
    + `Ventas: <b>${pesos(k.ventas)}</b> · ${k.tickets} tickets\nUtilidad: <b>${pesos(k.utilidad)}</b> (${k.margen}%)\n`
    + `${k.gastos ? `Gastos: ${pesos(k.gastos)} · Utilidad neta: <b>${pesos(k.utilidad_neta)}</b>\n` : ''}`
    + `${metaDia > 0 ? `${barraMeta(k.ventas, metaDia)}\n` : ''}`
    + `${k.variacion === null ? '' : `${k.variacion >= 0 ? '📈 +' : '📉 '}${k.variacion}% vs ayer\n`}`
    + `${d.top_productos[0] ? `Estrella: ${escTg(d.top_productos[0].nombre)}\n` : ''}`
    + `${d.bajo_stock.length ? `📦 ${d.bajo_stock.length} productos con stock bajo (/stock)\n` : ''}`
    + `${abiertas.results.length ? `⚠️ Siguen abiertas: ${abiertas.results.map((t) => escTg(t.caja)).join(', ')}` : '✅ Todas las cajas cerradas'}`, {
    tipo: 'resumen', teclado: [[['📊 Ver detalle', '/hoy'], ['⏱ Por hora', '/horas']], [['🛒 Qué surtir', '/surtir'], ['🔔 Avisos', '/avisos']]],
  });
}

