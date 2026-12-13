// Bot de Telegram: vincular chats con usuarios del POS, alertas en tiempo real, comandos de consulta y resumen diario.
import {
  HttpError, json, leerJson, texto, exigir, puede, r2, leerConfig, offsetHoras, auditar,
} from './lib.js';
import { datosDashboard } from './api.js';
import { generarFaker, exportarFaker, TIPOS_FAKER } from './faker.js';

const API = (env) => env.TELEGRAM_API || 'https://api.telegram.org';
const VIGENCIA_CODIGO = 10 * 60;

// ---------- Utilidades ----------
export const escTg = (s) => String(s ?? '').replace(/[&<>]/gu, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const pesos = (n) => `$${(Number(n) || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fechaLocal = (cfg, dias = 0) => new Date(Date.now() + offsetHoras(cfg) * 3600_000 + dias * 86400_000).toISOString().slice(0, 10);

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
export async function notificar(env, mensaje, { permiso = 'reportes', tipo = 'general' } = {}) {
  try {
    const tg = await configTelegram(env);
    if (!tg.token) return;
    const cfg = await leerConfig(env);
    if (cfg[`tg_alerta_${tipo}`] === '0') return;
    const { results } = await env.DB.prepare(
      `SELECT c.chat_id, u.rol FROM telegram_chats c JOIN usuarios u ON u.id = c.usuario_id WHERE c.alertas = 1 AND u.activo = 1`,
    ).all();
    const destinos = results.filter((c) => puede({ rol: c.rol }, permiso));
    await Promise.allSettled(destinos.map((c) => enviar(env, tg.token, c.chat_id, mensaje)));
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

export function alertaCorte(c) {
  const t = c.turno;
  const d = Number(t.diferencia) || 0;
  const den = t.denominaciones ? Object.entries(t.denominaciones).filter(([, n]) => n > 0)
    .sort((a, b) => Number(b[0]) - Number(a[0])).map(([v, n]) => `${n}×$${v}`).join(' · ') : '';
  return `🔒 <b>Corte Z · ${escTg(t.caja)}</b>\nCajero: ${escTg(t.usuario || '')}\nVentas: <b>${pesos(c.ventas.total)}</b> (${c.ventas.tickets} tickets)\n`
    + `${Object.entries(c.por_metodo).map(([m, v]) => `• ${escTg(m)}: ${pesos(v)}`).join('\n')}\n`
    + `Efectivo esperado: ${pesos(t.esperado ?? c.efectivo_esperado)}\nContado: ${pesos(t.contado)}\n`
    + `${Math.abs(d) < 0.01 ? '✅ Cuadró exacto' : `${d > 0 ? '🔵 Sobrante' : '🔴 Faltante'}: <b>${pesos(Math.abs(d))}</b>`}`
    + `${den ? `\n💵 ${escTg(den)}` : ''}${t.notas ? `\n📝 ${escTg(t.notas)}` : ''}`;
}

async function huella(token) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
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
const COMANDOS = [
  ['menu', 'Menú principal'],
  ['hoy', 'Ventas de hoy'],
  ['ayer', 'Ventas de ayer'],
  ['semana', 'Últimos 7 días'],
  ['mes', 'Este mes'],
  ['cajas', 'Cajas abiertas y efectivo'],
  ['ultimas', 'Últimas ventas'],
  ['ticket', 'Detalle de un ticket: /ticket 123'],
  ['precio', 'Buscar producto: /precio coca'],
  ['stock', 'Productos con stock bajo'],
  ['top', 'Más vendidos del mes'],
  ['deudores', 'Clientes con saldo pendiente'],
  ['faker', 'Datos de prueba: /faker clientes 50 (o /faker todo)'],
  ['alertas', 'Prender o apagar alertas'],
  ['desvincular', 'Desvincular este chat'],
  ['ayuda', 'Qué puedo hacer'],
];

const TECLADO = {
  inline_keyboard: [
    [{ text: '📊 Hoy', callback_data: '/hoy' }, { text: '📅 Ayer', callback_data: '/ayer' }, { text: '🗓 Semana', callback_data: '/semana' }],
    [{ text: '💰 Cajas', callback_data: '/cajas' }, { text: '🧾 Últimas', callback_data: '/ultimas' }, { text: '🏆 Top', callback_data: '/top' }],
    [{ text: '📦 Stock bajo', callback_data: '/stock' }, { text: '📒 Deudores', callback_data: '/deudores' }],
    [{ text: '🧪 Datos de prueba', callback_data: '/faker' }, { text: '🔔 Alertas', callback_data: '/alertas' }],
  ],
};

export async function webhookTelegram(env, request, ctx) {
  const tg = await configTelegram(env);
  if (!tg.token || !tg.secreto || !seguroIgual(request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '', tg.secreto)) {
    return new Response('No autorizado', { status: 401 });
  }
  const upd = await request.json().catch(() => null);
  if (!upd) return new Response('ok');
  const trabajo = procesarUpdate(env, tg, upd).catch((e) => console.error('Error del bot', e?.stack || e));
  if (ctx?.waitUntil) ctx.waitUntil(trabajo); else await trabajo;
  return new Response('ok');
}

async function procesarUpdate(env, tg, upd) {
  let chatId; let textoMsg; let nombre;
  if (upd.callback_query) {
    const q = upd.callback_query;
    chatId = String(q.message?.chat?.id || q.from.id);
    textoMsg = String(q.data || '');
    nombre = q.from.first_name;
    llamarTelegram(env, tg.token, 'answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
  } else if (upd.message?.text) {
    chatId = String(upd.message.chat.id);
    textoMsg = upd.message.text.trim();
    nombre = upd.message.chat.title || [upd.message.from?.first_name, upd.message.from?.last_name].filter(Boolean).join(' ');
    if (upd.message.chat.type !== 'private') {
      // En grupos solo se responde a comandos explícitos.
      if (!textoMsg.startsWith('/')) return;
    }
  } else return;

  const [cmdBruto, ...args] = textoMsg.split(/\s+/u);
  const cmd = cmdBruto.toLowerCase().replace(/@.*$/u, '');
  const responder = (t, extra) => enviar(env, tg.token, chatId, t, extra);

  const vinculo = await env.DB.prepare(
    `SELECT c.*, u.id AS uid, u.nombre AS unombre, u.rol, u.activo FROM telegram_chats c JOIN usuarios u ON u.id = c.usuario_id WHERE c.chat_id = ?`,
  ).bind(chatId).first();

  if (cmd === '/start' && args[0]) return vincular(env, tg, chatId, nombre, args[0], responder);
  if (!vinculo || !vinculo.activo) {
    return responder('👋 Soy el bot de <b>POS Pro</b>.\n\nEste chat aún no está vinculado. Para vincularlo:\n1. Entra al POS con tu usuario.\n2. Toca <b>Mi cuenta → 📲 Vincular mi Telegram</b> (o el menú <b>Telegram → Vincular mi chat</b>).\n3. Toca <b>Abrir Telegram</b>, o mándame <code>/start</code> y el código de 6 números.');
  }
  const usuario = { id: vinculo.uid, nombre: vinculo.unombre, rol: vinculo.rol };
  const cfg = await leerConfig(env);

  switch (cmd) {
    case '/start': case '/menu': case '/ayuda': case '/help':
      return responder(`Hola <b>${escTg(usuario.nombre)}</b> (${escTg(usuario.rol)}) 👋\n¿Qué quieres ver de <b>${escTg(cfg.tienda_nombre)}</b>?\n\n`
        + COMANDOS.map(([c, d]) => `/${c} — ${escTg(d)}`).join('\n'), { reply_markup: TECLADO });
    case '/hoy': return resumenPeriodo(env, cfg, usuario, responder, fechaLocal(cfg), fechaLocal(cfg), 'Hoy');
    case '/ayer': return resumenPeriodo(env, cfg, usuario, responder, fechaLocal(cfg, -1), fechaLocal(cfg, -1), 'Ayer');
    case '/semana': return resumenPeriodo(env, cfg, usuario, responder, fechaLocal(cfg, -6), fechaLocal(cfg), 'Últimos 7 días');
    case '/mes': return resumenPeriodo(env, cfg, usuario, responder, `${fechaLocal(cfg).slice(0, 8)}01`, fechaLocal(cfg), 'Este mes');
    case '/cajas': return cajas(env, usuario, responder);
    case '/ultimas': return ultimas(env, usuario, responder);
    case '/ticket': return ticket(env, usuario, responder, args[0]);
    case '/precio': case '/buscar': return precio(env, responder, args.join(' '));
    case '/stock': return stock(env, usuario, responder);
    case '/top': return top(env, cfg, usuario, responder);
    case '/deudores': return deudores(env, usuario, responder);
    case '/faker': case '/fake': case 'faker': case 'fake': case '/datos': return faker(env, tg, chatId, usuario, responder, args);
    case '/alertas': {
      const nuevo = args[0] ? (/^(on|si|sí|1|prender)$/iu.test(args[0]) ? 1 : 0) : (vinculo.alertas ? 0 : 1);
      await env.DB.prepare('UPDATE telegram_chats SET alertas = ? WHERE chat_id = ?').bind(nuevo, chatId).run();
      return responder(nuevo ? '🔔 Alertas <b>prendidas</b>: te aviso de ventas grandes, cancelaciones, cortes, stock bajo y accesos.' : '🔕 Alertas <b>apagadas</b>. Puedes seguir consultando con los comandos.');
    }
    case '/desvincular':
      await env.DB.prepare('DELETE FROM telegram_chats WHERE chat_id = ?').bind(chatId).run();
      return responder('🔌 Listo, este chat ya no está vinculado al POS.');
    default:
      if (!textoMsg.startsWith('/')) return precio(env, responder, textoMsg); // texto libre = buscar producto
      return responder('No conozco ese comando. Manda /menu para ver las opciones.');
  }
}

async function vincular(env, tg, chatId, nombre, codigo, responder) {
  const ahora = Math.floor(Date.now() / 1000);
  const c = await env.DB.prepare('SELECT * FROM telegram_codigos WHERE codigo = ? AND expira >= ?').bind(String(codigo).slice(0, 12), ahora).first();
  if (!c) return responder('❌ Ese código no existe o ya venció. Genera otro en el POS (Mi cuenta → Telegram).');
  const u = await env.DB.prepare('SELECT id, nombre, rol, activo FROM usuarios WHERE id = ?').bind(c.usuario_id).first();
  if (!u?.activo) return responder('❌ El usuario de ese código está desactivado.');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM telegram_codigos WHERE codigo = ?').bind(c.codigo),
    env.DB.prepare(`INSERT INTO telegram_chats (chat_id, usuario_id, nombre) VALUES (?, ?, ?)
      ON CONFLICT(chat_id) DO UPDATE SET usuario_id = excluded.usuario_id, nombre = excluded.nombre`).bind(chatId, u.id, String(nombre || '').slice(0, 80)),
    env.DB.prepare('INSERT INTO auditoria (usuario_id, accion, detalle, ip) VALUES (?, ?, ?, ?)').bind(u.id, 'telegram_vinculado', `chat ${chatId}`, 'telegram'),
  ]);
  return responder(`✅ <b>Vinculado</b> con el usuario <b>${escTg(u.nombre)}</b> (${escTg(u.rol)}).\nDesde aquí puedes consultar ventas, cajas, precios y recibir alertas.`, { reply_markup: TECLADO });
}

const sinPermiso = (responder) => responder('🔒 Tu usuario del POS no tiene permiso para ver esto.');

async function resumenPeriodo(env, cfg, usuario, responder, desde, hasta, titulo) {
  if (!puede(usuario, 'reportes')) {
    // Cajeros: solo sus propias ventas del día.
    const hoy = await datosPropios(env, cfg, usuario);
    return responder(`🧾 <b>Tus ventas de hoy</b>\n${hoy.n} tickets · <b>${pesos(hoy.total)}</b>`);
  }
  const d = await datosDashboard(env, desde, hasta);
  const k = d.kpis;
  const flecha = k.variacion === null ? '' : ` (${k.variacion >= 0 ? '📈 +' : '📉 '}${k.variacion}% vs periodo anterior)`;
  return responder(`📊 <b>${escTg(titulo)}</b> · ${escTg(cfg.tienda_nombre)}\n${desde === hasta ? escTg(desde) : `${escTg(desde)} → ${escTg(hasta)}`}\n\n`
    + `Ventas: <b>${pesos(k.ventas)}</b>${flecha}\nTickets: <b>${k.tickets}</b> · Promedio ${pesos(k.promedio)}\n`
    + `Utilidad: <b>${pesos(k.utilidad)}</b> (${k.margen}%)\nDescuentos: ${pesos(k.descuentos)}\n`
    + `${k.devoluciones ? `Devoluciones: ${pesos(k.devoluciones)} (${k.devoluciones_n})\n` : ''}${k.canceladas ? `Canceladas: ${k.canceladas} (${pesos(k.canceladas_total)})\n` : ''}`
    + `${d.por_metodo.length ? `\n<b>Formas de pago</b>\n${d.por_metodo.map((m) => `• ${escTg(m.metodo)}: ${pesos(m.total)}`).join('\n')}\n` : ''}`
    + `${d.top_productos.length ? `\n<b>Lo más vendido</b>\n${d.top_productos.slice(0, 5).map((p, i) => `${i + 1}. ${escTg(p.nombre)} — ${pesos(p.ventas)}`).join('\n')}\n` : ''}`
    + `${d.por_cajero.length > 1 ? `\n<b>Por cajero</b>\n${d.por_cajero.map((c) => `• ${escTg(c.cajero)}: ${pesos(c.ventas)} (${c.tickets})`).join('\n')}` : ''}`);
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
  return responder(`💰 <b>Cajas abiertas</b>\n\n${res.map((c) => `<b>${escTg(c.turno.caja)}</b> · ${escTg(c.turno.usuario)}\nVentas ${pesos(c.ventas.total)} (${c.ventas.tickets})\nEfectivo en cajón: <b>${pesos(c.efectivo_esperado)}</b>`).join('\n\n')}`);
}

async function ultimas(env, usuario, responder) {
  const propias = !puede(usuario, 'ventas_ver');
  const { results } = await env.DB.prepare(
    `SELECT v.id, v.fecha, v.total, v.estado, u.nombre AS cajero FROM ventas v JOIN usuarios u ON u.id = v.usuario_id
      ${propias ? 'WHERE v.usuario_id = ?' : ''} ORDER BY v.id DESC LIMIT 10`,
  ).bind(...(propias ? [usuario.id] : [])).all();
  if (!results.length) return responder('Aún no hay ventas.');
  return responder(`🧾 <b>Últimas ventas</b>\n${results.map((v) => `#${String(v.id).padStart(6, '0')} ${v.fecha.slice(11, 16)} UTC · <b>${pesos(v.total)}</b> · ${escTg(v.cajero)}${v.estado !== 'pagada' ? ` · ${escTg(v.estado)}` : ''}`).join('\n')}\n\nDetalle: /ticket FOLIO`);
}

async function ticket(env, usuario, responder, folio) {
  const id = Number(String(folio || '').replace(/\D/gu, ''));
  if (!id) return responder('Escribe el folio, por ejemplo: <code>/ticket 125</code>');
  const { detalleVenta } = await import('./ventas.js');
  let v;
  try { v = await detalleVenta(env, id); } catch { return responder('No encontré ese ticket.'); }
  if (!puede(usuario, 'ventas_ver') && v.usuario_id !== usuario.id) return sinPermiso(responder);
  return responder(`🧾 <b>Ticket ${v.folio}</b> · ${escTg(v.estado)}\n${escTg(v.fecha)} UTC · ${escTg(v.caja || '')} · ${escTg(v.cajero)}${v.cliente ? `\n👤 ${escTg(v.cliente)}` : ''}\n\n`
    + `${v.items.map((i) => `• ${escTg(i.nombre)} × ${i.cantidad} = ${pesos(i.total)}`).join('\n')}\n\n`
    + `${v.descuento > 0 ? `Descuento: ${pesos(v.descuento)}\n` : ''}<b>Total: ${pesos(v.total)}</b>\n${v.pagos.map((p) => `${escTg(p.metodo)}: ${pesos(p.monto)}`).join(' · ')}${v.cambio > 0 ? `\nCambio: ${pesos(v.cambio)}` : ''}`);
}

async function precio(env, responder, q) {
  q = String(q || '').trim().slice(0, 60);
  if (!q) return responder('Escribe qué buscas, por ejemplo: <code>/precio coca</code> o un código de barras.');
  const like = `%${q.replace(/[%_]/gu, '')}%`;
  const { results } = await env.DB.prepare(
    `SELECT nombre, precio, precio_mayoreo, cantidad_mayoreo, stock, unidad, inventariable FROM productos
      WHERE activo = 1 AND (codigo = ? OR sku = ? OR plu = ? OR nombre LIKE ?) ORDER BY (codigo = ?) DESC, nombre LIMIT 8`,
  ).bind(q, q, q, like, q).all();
  if (!results.length) return responder(`No encontré «${escTg(q)}».`);
  return responder(`🔎 <b>${escTg(q)}</b>\n${results.map((p) => `• <b>${escTg(p.nombre)}</b>: ${pesos(p.precio)}/${escTg(p.unidad)}`
    + `${p.precio_mayoreo ? ` (mayoreo ${pesos(p.precio_mayoreo)} desde ${p.cantidad_mayoreo})` : ''}${p.inventariable ? ` · stock ${r2(p.stock)}` : ''}`).join('\n')}`);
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
  const { results } = await env.DB.prepare('SELECT nombre, telefono, saldo, limite_credito FROM clientes WHERE saldo > 0 AND activo = 1 ORDER BY saldo DESC LIMIT 25').all();
  if (!results.length) return responder('✅ Nadie te debe.');
  const total = results.reduce((s, c) => s + c.saldo, 0);
  return responder(`📒 <b>Clientes con saldo</b> · total ${pesos(total)}\n${results.map((c) => `• ${escTg(c.nombre)}: <b>${pesos(c.saldo)}</b> de ${pesos(c.limite_credito)}`).join('\n')}`);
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
  let tipo = null; let n = null; let formato = 'csv';
  for (const a of args.map((x) => x.toLowerCase())) {
    if (ALIAS_FAKER[a]) tipo = ALIAS_FAKER[a];
    else if (/^\d+$/u.test(a)) n = Number(a);
    else if (['csv', 'json', 'sql', 'excel'].includes(a)) formato = a === 'excel' ? 'csv' : a;
    else return responder(`No entendí «${escTg(a)}». Ejemplo: <code>/faker clientes 50 csv</code> o <code>fake productos 20</code>.`);
  }
  if (!tipo) {
    return responder(`🧪 <b>Generador de datos de prueba</b>\nEscribe <code>/faker tipo cantidad formato</code> (o sin diagonal: <code>fake clientes 50</code>).\n\n`
      + `Tipos: ${TIPOS_FAKER.map((t) => `<code>${t.id}</code>`).join(', ')} o <code>todo</code>\nFormatos: <code>csv</code> (Excel, por defecto), <code>json</code>, <code>sql</code> · hasta 5000\n\nO toca un botón:`, {
      reply_markup: { inline_keyboard: [
        ...[['clientes', 'productos'], ['ventas', 'empleados'], ['proveedores', 'direcciones'], ['usuarios', 'tarjetas']].map((fila) => fila.map((t) => (
          { text: `${ICONOS_FAKER[t]} 50 ${t}`, callback_data: `/faker ${t} 50 csv` }))),
        [{ text: '🗂 Todo (50 de cada uno)', callback_data: '/faker todo 50 csv' }],
      ] },
    });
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
  await notificar(env, `🌙 <b>Cierre del día · ${escTg(cfg.tienda_nombre)}</b>\n${escTg(hoy)}\n\n`
    + `Ventas: <b>${pesos(k.ventas)}</b> · ${k.tickets} tickets\nUtilidad: <b>${pesos(k.utilidad)}</b> (${k.margen}%)\n`
    + `${k.variacion === null ? '' : `${k.variacion >= 0 ? '📈 +' : '📉 '}${k.variacion}% vs ayer\n`}`
    + `${d.top_productos[0] ? `Estrella: ${escTg(d.top_productos[0].nombre)}\n` : ''}`
    + `${d.bajo_stock.length ? `📦 ${d.bajo_stock.length} productos con stock bajo (/stock)\n` : ''}`
    + `${abiertas.results.length ? `⚠️ Siguen abiertas: ${abiertas.results.map((t) => escTg(t.caja)).join(', ')}` : '✅ Todas las cajas cerradas'}`, { tipo: 'resumen' });
}

