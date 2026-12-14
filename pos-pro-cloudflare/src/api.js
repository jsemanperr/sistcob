// Rutas de la API del POS.
import {
  HttpError, json, leerJson, texto, numero, r2, r3, esGranel, exigir, puede, hashSecreto, verificarSecreto,
  crearToken, leerToken, cookieSesion, leerCookie, COOKIE, ipCliente, auditar, sqlAuditar, leerConfig, validarConfig,
  CONFIG_DEFAULT, CONFIG_PRIVADA, rangoUtc, offsetHoras, verificarTotp, nuevoSecretoTotp,
} from './lib.js';
import {
  cotizar, resumenCotizacion, crearVenta, supervisor, detalleVenta, cancelarVenta, devolucion,
  turnoAbierto, resumenTurno, abrirTurno, movimientoCaja, cerrarTurno, corteTurno,
} from './ventas.js';
import { datosDemo } from './demo.js';
import {
  rutasTelegram, webhookTelegram, autoConfigurarTelegram, notificar, enFondo, alertaVenta, alertaStock, alertaCorte, escTg, avisoTopeEfectivo,
} from './telegram.js';
import { generarFaker, exportarFaker, TIPOS_FAKER } from './faker.js';
import { rutasGastos, calcularAvisos, datosInicio } from './gastos.js';
import { rutasSimulacion } from './simulacion.js';

const UNIDADES = ['pz', 'kg', 'g', 'l', 'm', 'caja', 'paq'];
const ROLES = ['admin', 'gerente', 'cajero'];
const LOGIN_MAX = 5;
const LOGIN_VENTANA = 15 * 60;

function usuarioPublico(u) {
  return { id: u.id, nombre: u.nombre, usuario: u.usuario, rol: u.rol, activo: !!u.activo, tiene_pin: !!u.pin_hash, tiene_2fa: !!u.totp_secreto, creado: u.creado };
}

export async function usuarioActual(env, request) {
  const datos = await leerToken(env, leerCookie(request, COOKIE));
  if (!datos) return null;
  const u = await env.DB.prepare('SELECT * FROM usuarios WHERE id = ?').bind(datos.u).first();
  if (!u || !u.activo || u.version_token !== datos.v) return null;
  return u;
}

// ---------- Límite de intentos de login ----------
async function verificarBloqueo(env, claves) {
  const ahora = Math.floor(Date.now() / 1000);
  for (const clave of claves) {
    const f = await env.DB.prepare('SELECT * FROM login_intentos WHERE clave = ?').bind(clave).first();
    if (f && f.bloqueado_hasta > ahora) {
      const min = Math.ceil((f.bloqueado_hasta - ahora) / 60);
      throw new HttpError(429, `Demasiados intentos. Espera ${min} min.`);
    }
  }
}
async function registrarFallo(env, claves) {
  const ahora = Math.floor(Date.now() / 1000);
  for (const [clave, max] of claves) {
    await env.DB.prepare(
      `INSERT INTO login_intentos (clave, fallos, primer_fallo, bloqueado_hasta) VALUES (?, 1, ?, 0)
       ON CONFLICT(clave) DO UPDATE SET
         fallos = CASE WHEN primer_fallo < ? THEN 1 ELSE fallos + 1 END,
         primer_fallo = CASE WHEN primer_fallo < ? THEN ? ELSE primer_fallo END,
         bloqueado_hasta = CASE WHEN primer_fallo >= ? AND fallos + 1 >= ? THEN ? ELSE bloqueado_hasta END`,
    ).bind(clave, ahora, ahora - LOGIN_VENTANA, ahora - LOGIN_VENTANA, ahora, ahora - LOGIN_VENTANA, max, ahora + LOGIN_VENTANA).run();
  }
}
async function limpiarFallos(env, clave) {
  await env.DB.prepare('DELETE FROM login_intentos WHERE clave = ?').bind(clave).run();
}

async function iniciarSesion(env, request, modo, ctx) {
  const body = await leerJson(request);
  const usuario = texto(body.usuario, 'Usuario', { max: 60, requerido: true }).toLowerCase();
  const secreto = String((modo === 'pin' ? body.pin : body.password) ?? '');
  const ip = ipCliente(request);
  const claveU = `u:${usuario}`;
  const claveIp = `ip:${ip}`;
  await verificarBloqueo(env, [claveU, claveIp]);
  const u = await env.DB.prepare('SELECT * FROM usuarios WHERE usuario = ?').bind(usuario).first();
  const ok = u && u.activo && (modo === 'pin' ? await verificarSecreto(secreto, u.pin_hash) : await verificarSecreto(secreto, u.pass_hash));
  if (!ok) {
    await registrarFallo(env, [[claveU, LOGIN_MAX], [claveIp, LOGIN_MAX * 4]]);
    await auditar(env, u, 'login_fallido', `${usuario} (${modo})`, request);
    await avisarSiBloqueado(env, ctx, claveU, usuario, request);
    throw new HttpError(401, modo === 'pin' ? 'PIN incorrecto' : 'Usuario o contraseña incorrectos');
  }
  if (u.totp_secreto) {
    if (!body.codigo) throw new HttpError(401, 'Escribe el código de 6 dígitos de tu app de autenticación', { requiere_2fa: true });
    const cont = await verificarTotp(u.totp_secreto, body.codigo, u.totp_ultimo);
    if (!cont) {
      await registrarFallo(env, [[claveU, LOGIN_MAX], [claveIp, LOGIN_MAX * 4]]);
      await auditar(env, u, 'login_fallido', `${usuario} (código 2FA)`, request);
      await avisarSiBloqueado(env, ctx, claveU, usuario, request);
      throw new HttpError(401, 'Código de verificación incorrecto o ya usado', { requiere_2fa: true });
    }
    await env.DB.prepare('UPDATE usuarios SET totp_ultimo = ? WHERE id = ?').bind(cont, u.id).run();
  }
  await limpiarFallos(env, claveU);
  await auditar(env, u, 'login', modo, request);
  if (u.rol === 'admin') {
    enFondo(ctx, notificar(env, `🔑 <b>Entró ${escTg(u.nombre)}</b> (admin) al POS\n${escTg(origen(request))}${u.totp_secreto ? ' · con 2 pasos' : ' · ⚠️ sin verificación en 2 pasos'}`, { permiso: 'usuarios', tipo: 'seguridad' }));
  }
  const token = await crearToken(env, u);
  return json({ usuario: usuarioPublico(u) }, 200, { 'Set-Cookie': cookieSesion(request, token) });
}

function origen(request) {
  const cf = request.cf || {};
  return [cf.city, cf.country, `IP ${ipCliente(request)}`].filter(Boolean).join(' · ');
}

async function avisarSiBloqueado(env, ctx, claveU, usuario, request) {
  const f = await env.DB.prepare('SELECT bloqueado_hasta FROM login_intentos WHERE clave = ?').bind(claveU).first();
  if (f && f.bloqueado_hasta > Math.floor(Date.now() / 1000)) {
    enFondo(ctx, notificar(env, `🚨 <b>Intentos fallidos</b>: el usuario <b>${escTg(usuario)}</b> quedó bloqueado 15 min.\n${escTg(origen(request))}`, { permiso: 'usuarios', tipo: 'seguridad' }));
  }
}

// ---------- Helpers de fila ----------
function datosProducto(b, parcial = false) {
  const d = {};
  const set = (k, v) => { if (v !== undefined) d[k] = v; };
  if (!parcial || b.nombre !== undefined) d.nombre = texto(b.nombre, 'Nombre', { max: 120, requerido: true });
  set('sku', b.sku !== undefined ? texto(b.sku, 'SKU', { max: 40 }) : undefined);
  set('codigo', b.codigo !== undefined ? texto(b.codigo, 'Código de barras', { max: 40 }) : undefined);
  set('plu', b.plu !== undefined ? texto(b.plu, 'PLU', { max: 10 }) : undefined);
  if (d.codigo && !/^[\w.-]+$/u.test(d.codigo)) throw new HttpError(400, 'El código de barras solo admite letras, números, punto y guion');
  if (d.plu && !/^\d{1,5}$/u.test(d.plu)) throw new HttpError(400, 'El PLU de báscula son hasta 5 dígitos');
  set('descripcion', b.descripcion !== undefined ? texto(b.descripcion, 'Descripción', { max: 500 }) : undefined);
  set('categoria_id', b.categoria_id !== undefined ? (b.categoria_id ? numero(b.categoria_id, 'Categoría', { entero: true }) : null) : undefined);
  set('proveedor_id', b.proveedor_id !== undefined ? (b.proveedor_id ? numero(b.proveedor_id, 'Proveedor', { entero: true }) : null) : undefined);
  if (b.unidad !== undefined || !parcial) {
    const u = b.unidad || 'pz';
    if (!UNIDADES.includes(u)) throw new HttpError(400, 'Unidad inválida');
    d.unidad = u;
  }
  if (b.precio !== undefined || !parcial) d.precio = r2(numero(b.precio, 'Precio', { min: 0, max: 10_000_000, requerido: true }));
  set('costo', b.costo !== undefined ? r2(numero(b.costo, 'Costo', { min: 0, max: 10_000_000 }) || 0) : undefined);
  set('precio_mayoreo', b.precio_mayoreo !== undefined ? (b.precio_mayoreo === '' || b.precio_mayoreo === null ? null : r2(numero(b.precio_mayoreo, 'Precio mayoreo', { min: 0 }))) : undefined);
  set('cantidad_mayoreo', b.cantidad_mayoreo !== undefined ? (b.cantidad_mayoreo === '' || b.cantidad_mayoreo === null ? null : numero(b.cantidad_mayoreo, 'Cantidad mayoreo', { min: 0.001 })) : undefined);
  if (b.iva !== undefined) {
    const iva = Number(b.iva);
    if (![0, 0.08, 0.16].includes(iva)) throw new HttpError(400, 'IVA debe ser 0, 8 o 16 %');
    d.iva = iva;
  }
  set('inventariable', b.inventariable !== undefined ? (b.inventariable ? 1 : 0) : undefined);
  set('stock_min', b.stock_min !== undefined ? numero(b.stock_min, 'Stock mínimo', { min: 0 }) || 0 : undefined);
  set('stock_max', b.stock_max !== undefined ? numero(b.stock_max, 'Stock máximo', { min: 0 }) || 0 : undefined);
  set('emoji', b.emoji !== undefined ? texto(b.emoji, 'Emoji', { max: 8 }) : undefined);
  set('favorito', b.favorito !== undefined ? (b.favorito ? 1 : 0) : undefined);
  set('activo', b.activo !== undefined ? (b.activo ? 1 : 0) : undefined);
  return d;
}

function errorUnico(e) {
  const s = String(e?.message || e);
  if (s.includes('UNIQUE') && s.includes('codigo')) return new HttpError(409, 'Ya existe un producto con ese código de barras');
  if (s.includes('UNIQUE') && s.includes('sku')) return new HttpError(409, 'Ya existe un producto con ese SKU');
  if (s.includes('UNIQUE') && s.includes('plu')) return new HttpError(409, 'Ya existe un producto con ese PLU');
  if (s.includes('UNIQUE') && s.includes('telefono')) return new HttpError(409, 'Ya existe un cliente con ese teléfono');
  if (s.includes('UNIQUE') && s.includes('usuario')) return new HttpError(409, 'Ese nombre de usuario ya existe');
  if (s.includes('UNIQUE') && s.includes('nombre')) return new HttpError(409, 'Ya existe uno con ese nombre');
  return e;
}

function telefono(v) {
  const t = texto(v, 'Teléfono', { max: 20 });
  if (!t) return null;
  const d = t.replace(/\D/gu, '');
  if (d.length < 10) throw new HttpError(400, 'El teléfono debe tener 10 dígitos');
  return d.slice(-10);
}

async function siguienteCodigoInterno(env) {
  const f = await env.DB.prepare("SELECT MAX(CAST(substr(codigo, 3, 10) AS INTEGER)) AS n FROM productos WHERE codigo LIKE '29%' AND length(codigo) = 13").first();
  const n = (f?.n || 0) + 1;
  const base = `29${String(n).padStart(10, '0')}`;
  return base + digitoEan(base);
}
export function digitoEan(doce) {
  let s = 0;
  for (let i = 0; i < 12; i++) s += Number(doce[i]) * (i % 2 ? 3 : 1);
  return String((10 - (s % 10)) % 10);
}

async function actualizarFila(env, tabla, id, datos) {
  const claves = Object.keys(datos);
  if (!claves.length) throw new HttpError(400, 'Nada que actualizar');
  const extra = tabla === 'productos' ? ", actualizado = datetime('now')" : '';
  const r = await env.DB.prepare(`UPDATE ${tabla} SET ${claves.map((k) => `${k} = ?`).join(', ')}${extra} WHERE id = ?`)
    .bind(...claves.map((k) => datos[k]), id).run();
  if (!r.meta.changes) throw new HttpError(404, 'No encontrado');
}

async function insertarFila(env, tabla, datos) {
  const claves = Object.keys(datos);
  const r = await env.DB.prepare(`INSERT INTO ${tabla} (${claves.join(', ')}) VALUES (${claves.map(() => '?').join(', ')})`)
    .bind(...claves.map((k) => datos[k])).run();
  return r.meta.last_row_id;
}

const paginar = (url, defecto = 50, max = 500) => {
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || defecto, 1), max);
  const offset = Math.max(Number(url.searchParams.get('offset')) || 0, 0);
  return { limit, offset };
};

function csv(filas, columnas) {
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (/^[=+\-@\t\r]/u.test(s)) s = `'${s}`; // evita inyección de fórmulas en Excel
    return /[",\n;]/u.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return '﻿' + [columnas.join(','), ...filas.map((f) => columnas.map((c) => esc(f[c])).join(','))].join('\n');
}

// ======================================================================
export async function manejarApi(request, env, url, ctx) {
  const ruta = url.pathname.replace(/^\/api/u, '') || '/';
  const metodo = request.method;
  const partes = ruta.split('/').filter(Boolean);

  // Webhook del bot: lo autentica la cabecera secreta que solo conoce Telegram.
  if (ruta === '/telegram/webhook' && metodo === 'POST') return webhookTelegram(env, request, ctx);

  // Protección CSRF básica: las escrituras deben llevar la cabecera propia del POS.
  if (metodo !== 'GET' && metodo !== 'HEAD' && request.headers.get('X-POS') !== '1') {
    throw new HttpError(403, 'Petición rechazada');
  }

  // --- Públicas ---
  if (ruta === '/salud') {
    enFondo(ctx, autoConfigurarTelegram(env, url).catch((e) => console.error('Telegram automático', e.message)));
    const f = await env.DB.prepare('SELECT COUNT(*) AS n FROM usuarios').first();
    return json({ ok: true, configurado: f.n > 0 });
  }
  if (ruta === '/setup' && metodo === 'GET') {
    const f = await env.DB.prepare('SELECT COUNT(*) AS n FROM usuarios').first();
    const cfg = await leerConfig(env);
    return json({ necesita_setup: f.n === 0, requiere_codigo: f.n === 0 && !!env.SETUP_TOKEN, tienda: cfg.tienda_nombre });
  }
  if (ruta === '/setup' && metodo === 'POST') return setup(env, request);
  if (ruta === '/auth/login' && metodo === 'POST') return iniciarSesion(env, request, 'password', ctx);
  if (ruta === '/auth/pin' && metodo === 'POST') return iniciarSesion(env, request, 'pin', ctx);
  if (ruta === '/auth/logout' && metodo === 'POST') {
    return json({ ok: true }, 200, { 'Set-Cookie': cookieSesion(request, '', 0) });
  }
  if (partes[0] === 'ticket' && partes[1] && metodo === 'GET') {
    // Ticket público por su uid (para compartir por WhatsApp).
    const v = await env.DB.prepare('SELECT id FROM ventas WHERE uid = ?').bind(partes[1]).first();
    if (!v) throw new HttpError(404, 'Ticket no encontrado');
    const venta = await detalleVenta(env, v.id);
    const cfg = await leerConfig(env);
    delete venta.costo_total; delete venta.cliente_saldo; delete venta.cliente_telefono;
    venta.items.forEach((i) => delete i.costo);
    return json({ venta, tienda: tiendaPublica(cfg) });
  }

  // --- Requieren sesión ---
  const yo = await usuarioActual(env, request);
  if (!yo) throw new HttpError(401, 'Tu sesión terminó, vuelve a entrar');

  if (ruta === '/auth/yo') {
    const cfg = await leerConfig(env);
    return json({ usuario: usuarioPublico(yo), permisos: permisosDe(yo), tienda: tiendaPublica(cfg) });
  }
  if (ruta === '/auth/cambiar-password' && metodo === 'POST') {
    const b = await leerJson(request);
    if (!(await verificarSecreto(String(b.actual || ''), yo.pass_hash))) throw new HttpError(400, 'La contraseña actual no coincide');
    validarPassword(b.nueva);
    await env.DB.prepare('UPDATE usuarios SET pass_hash = ?, version_token = version_token + 1 WHERE id = ?')
      .bind(await hashSecreto(b.nueva), yo.id).run();
    const u = await env.DB.prepare('SELECT * FROM usuarios WHERE id = ?').bind(yo.id).first();
    await auditar(env, yo, 'password_cambiado', null, request);
    return json({ ok: true }, 200, { 'Set-Cookie': cookieSesion(request, await crearToken(env, u)) });
  }
  if (ruta === '/auth/2fa/iniciar' && metodo === 'POST') {
    const b = await leerJson(request);
    if (!(await verificarSecreto(String(b.password || ''), yo.pass_hash))) throw new HttpError(400, 'La contraseña no coincide');
    if (yo.totp_secreto) throw new HttpError(409, 'Ya tienes activada la verificación en dos pasos');
    const secreto = nuevoSecretoTotp();
    await env.DB.prepare('UPDATE usuarios SET totp_pendiente = ? WHERE id = ?').bind(secreto, yo.id).run();
    const cfg = await leerConfig(env);
    const emisor = encodeURIComponent(cfg.tienda_nombre || 'POS');
    return json({ secreto, uri: `otpauth://totp/${emisor}:${encodeURIComponent(yo.usuario)}?secret=${secreto}&issuer=${emisor}&algorithm=SHA1&digits=6&period=30` });
  }
  if (ruta === '/auth/2fa/activar' && metodo === 'POST') {
    const b = await leerJson(request);
    if (!yo.totp_pendiente) throw new HttpError(409, 'Primero genera la clave');
    const cont = await verificarTotp(yo.totp_pendiente, b.codigo, 0);
    if (!cont) throw new HttpError(400, 'El código no coincide; revisa la hora de tu celular y vuelve a intentar');
    await env.DB.batch([
      env.DB.prepare('UPDATE usuarios SET totp_secreto = totp_pendiente, totp_pendiente = NULL, totp_ultimo = ? WHERE id = ?').bind(cont, yo.id),
      sqlAuditar(env, yo, '2fa_activado', null, request),
    ]);
    return json({ ok: true });
  }
  if (ruta === '/auth/2fa/desactivar' && metodo === 'POST') {
    const b = await leerJson(request);
    if (!(await verificarSecreto(String(b.password || ''), yo.pass_hash))) throw new HttpError(400, 'La contraseña no coincide');
    if (!(await verificarTotp(yo.totp_secreto, b.codigo, yo.totp_ultimo))) throw new HttpError(400, 'Código de verificación incorrecto');
    await env.DB.batch([
      env.DB.prepare('UPDATE usuarios SET totp_secreto = NULL, totp_pendiente = NULL WHERE id = ?').bind(yo.id),
      sqlAuditar(env, yo, '2fa_desactivado', null, request),
    ]);
    return json({ ok: true });
  }
  if (ruta === '/auth/cerrar-todas' && metodo === 'POST') {
    await env.DB.batch([
      env.DB.prepare('UPDATE usuarios SET version_token = version_token + 1 WHERE id = ?').bind(yo.id),
      sqlAuditar(env, yo, 'sesiones_cerradas', 'Cerró sesión en todos los equipos', request),
    ]);
    const u = await env.DB.prepare('SELECT * FROM usuarios WHERE id = ?').bind(yo.id).first();
    return json({ ok: true }, 200, { 'Set-Cookie': cookieSesion(request, await crearToken(env, u)) });
  }
  if (ruta === '/auth/autorizar' && metodo === 'POST') {
    // Verifica un PIN de supervisor sin hacer nada más (para la interfaz).
    const b = await leerJson(request);
    const s = await supervisor(env, b, b.permiso || null);
    if (!s) {
      await registrarFallo(env, [[`ip:${ipCliente(request)}`, LOGIN_MAX * 4]]);
      throw new HttpError(403, 'Autorización rechazada');
    }
    return json({ ok: true, nombre: s.nombre });
  }

  // --- Catálogo para la caja (y modo sin conexión) ---
  if (ruta === '/catalogo' && metodo === 'GET') {
    const cfg = await leerConfig(env);
    const [prods, cats, promos] = await env.DB.batch([
      env.DB.prepare(`SELECT id, sku, codigo, plu, nombre, categoria_id, unidad, precio, precio_mayoreo, cantidad_mayoreo, iva,
                      inventariable, stock, stock_min, emoji, favorito FROM productos WHERE activo = 1 ORDER BY nombre`),
      env.DB.prepare('SELECT * FROM categorias ORDER BY orden, nombre'),
      env.DB.prepare(`SELECT id, nombre, tipo, valor, lleva, paga, alcance, producto_id, categoria_id, inicio, fin FROM promociones
                      WHERE activa = 1 AND (fin IS NULL OR fin = '' OR fin >= date('now', ?))`).bind(`${offsetHoras(cfg)} hours`),
    ]);
    return json({ productos: prods.results, categorias: cats.results, promociones: promos.results, tienda: tiendaPublica(cfg), generado: new Date().toISOString() });
  }

  if (ruta === '/cotizar' && metodo === 'POST') {
    exigir(yo, 'vender');
    const cfg = await leerConfig(env);
    return json(resumenCotizacion(await cotizar(env, yo, await leerJson(request), cfg)));
  }

  // --- Ventas ---
  if (ruta === '/ventas' && metodo === 'POST') {
    const cuerpoVenta = await leerJson(request);
    const r = await crearVenta(env, yo, cuerpoVenta, request);
    const cotId = Number(cuerpoVenta.cotizacion_id);
    if (!r.duplicada && Number.isInteger(cotId) && cotId > 0) {
      await env.DB.prepare("UPDATE cotizaciones SET estado = 'vendida', venta_id = ? WHERE id = ? AND estado = 'abierta'").bind(r.venta.id, cotId).run();
    }
    if (!r.duplicada) {
      enFondo(ctx, (async () => {
        const cfg = await leerConfig(env);
        const m = alertaVenta(cfg, r.venta);
        if (m) await notificar(env, m, { tipo: 'venta', teclado: [[['🧾 Ver ticket', '/ticket ' + r.venta.id]]] });
        const st = await alertaStock(env, r.venta);
        if (st) await notificar(env, st, { permiso: 'inventario', tipo: 'stock', teclado: [[['🛒 Qué surtir', '/surtir'], ['📦 Stock bajo', '/stock']]] });
        await avisoTopeEfectivo(env, cfg, r.venta.turno_id);
      })());
    }
    return json(r, r.duplicada ? 200 : 201);
  }
  if (ruta === '/ventas' && metodo === 'GET') return listarVentas(env, yo, url);
  if (partes[0] === 'ventas' && partes[1]) {
    let id = Number(partes[1]);
    if (partes[1] === 'folio') id = Number(String(partes[2] || '').replace(/\D/gu, ''));
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, 'Venta no encontrada');
    if (partes[1] !== 'folio' && partes[2] === 'cancelar' && metodo === 'POST') {
      const b = await leerJson(request);
      const v = await cancelarVenta(env, yo, id, b, request);
      enFondo(ctx, notificar(env, `❌ <b>Venta cancelada ${escTg(v.folio)}</b>\n${escTg(`$${v.total}`)} · por ${escTg(yo.nombre)}\nMotivo: ${escTg(b.motivo)}`, { tipo: 'cancelacion' }));
      return json(v);
    }
    if (partes[1] !== 'folio' && partes[2] === 'devolucion' && metodo === 'POST') {
      const r = await devolucion(env, yo, id, await leerJson(request), request);
      enFondo(ctx, notificar(env, `↩️ <b>Devolución en ${escTg(r.venta.folio)}</b>\n${escTg(`$${r.total}`)} · por ${escTg(yo.nombre)}`, { tipo: 'cancelacion' }));
      return json(r);
    }
    if (metodo === 'GET') {
      const v = await detalleVenta(env, id);
      if (!puede(yo, 'ventas_ver') && v.usuario_id !== yo.id) {
        const hoy = rangoUtc(null, null, await leerConfig(env));
        if (v.fecha < hoy.ini) throw new HttpError(403, 'Solo puedes ver tus ventas de hoy');
      }
      if (!puede(yo, 'reportes')) { delete v.costo_total; v.items.forEach((i) => delete i.costo); }
      return json(v);
    }
  }

  // --- En espera ---
  if (ruta === '/espera') {
    exigir(yo, 'vender');
    if (metodo === 'GET') {
      const { results } = await env.DB.prepare(`SELECT e.id, e.etiqueta, e.fecha, e.datos, u.nombre AS usuario FROM en_espera e
        JOIN usuarios u ON u.id = e.usuario_id ORDER BY e.id DESC LIMIT 50`).all();
      return json(results.map((r) => ({ ...r, datos: JSON.parse(r.datos) })));
    }
    if (metodo === 'POST') {
      const b = await leerJson(request);
      const datos = JSON.stringify(b.datos || {});
      if (datos.length > 200_000) throw new HttpError(413, 'Venta en espera demasiado grande');
      const id = await insertarFila(env, 'en_espera', { usuario_id: yo.id, etiqueta: texto(b.etiqueta, 'Etiqueta', { max: 60 }) || 'Venta', datos });
      return json({ id }, 201);
    }
  }
  if (partes[0] === 'espera' && partes[1] && metodo === 'DELETE') {
    exigir(yo, 'vender');
    await env.DB.prepare('DELETE FROM en_espera WHERE id = ?').bind(Number(partes[1])).run();
    return json({ ok: true });
  }

  // --- Turnos ---
  if (ruta === '/turno') {
    exigir(yo, 'turno');
    const cfg = await leerConfig(env);
    const caja = url.searchParams.get('caja') || String(cfg.cajas).split(',')[0].trim();
    const t = await turnoAbierto(env, caja);
    return json(t ? await resumenTurno(env, { ...t, usuario: (await env.DB.prepare('SELECT nombre FROM usuarios WHERE id = ?').bind(t.usuario_id).first())?.nombre }) : { turno: null, caja });
  }
  if (ruta === '/turno/abrir' && metodo === 'POST') return json(await abrirTurno(env, yo, await leerJson(request), request), 201);
  if (ruta === '/turno/movimiento' && metodo === 'POST') {
    const b = await leerJson(request);
    const r = await movimientoCaja(env, yo, b, request);
    if (b.tipo === 'salida') enFondo(ctx, notificar(env, `➖ <b>Retiro de efectivo</b> · ${escTg(r.turno.caja)}\n${escTg(`$${Number(b.monto).toFixed(2)}`)} por ${escTg(yo.nombre)}\nMotivo: ${escTg(b.motivo)}`, { tipo: 'caja' }));
    return json(r);
  }
  if (ruta === '/turno/cerrar' && metodo === 'POST') {
    const r = await cerrarTurno(env, yo, await leerJson(request), request);
    enFondo(ctx, notificar(env, alertaCorte(r), { tipo: 'caja', teclado: [[['🔒 Últimos cortes', '/cortes'], ['💰 Cajas', '/cajas']]] }));
    return json(r);
  }

  // --- Cotizaciones ---
  if (partes[0] === 'gastos') {
    const r = await rutasGastos(env, yo, request, partes, metodo, url);
    if (metodo === 'POST' && !partes[1]) {
      const g = await r.clone().json();
      if (g.de_caja) enFondo(ctx, notificar(env, `🧾 <b>Gasto pagado de caja</b>\n${escTg(`$${Number(g.monto).toFixed(2)}`)} · ${escTg(g.categoria)}: ${escTg(g.concepto)}\nPor ${escTg(yo.nombre)}`, { tipo: 'caja' }));
    }
    return r;
  }
  if (ruta === '/avisos' && metodo === 'GET') return json(await calcularAvisos(env, yo));
  if (ruta === '/simulacion' || ruta.startsWith('/simulacion/')) return json(await rutasSimulacion(env, yo, request, metodo, ruta, leerJson));
  if (ruta === '/inicio' && metodo === 'GET') return json(await datosInicio(env, yo));
  if (partes[0] === 'cotizaciones') return rutasCotizaciones(env, yo, request, partes, metodo, url);

  // --- Telegram ---
  if (partes[0] === 'telegram') return rutasTelegram(env, yo, request, partes, metodo, url);

  // --- Generador de datos de prueba ---
  if (ruta === '/faker/tipos' && metodo === 'GET') return json({ tipos: TIPOS_FAKER });
  if (ruta === '/faker/generar' && metodo === 'POST') {
    if (!puede(yo, 'productos') && !puede(yo, 'usuarios')) throw new HttpError(403, 'Tu usuario no tiene permiso para esto');
    const b = await leerJson(request);
    let res;
    try {
      res = generarFaker(b.tipo, Number(b.cantidad), { semilla: b.semilla === '' || b.semilla == null ? undefined : b.semilla });
    } catch (e) { throw new HttpError(400, e.message); }
    if (b.vista) return json({ semilla: res.semilla, registros: res.registros.slice(0, 50), total: res.registros.length });
    let arch;
    try { arch = exportarFaker(res.registros, b.tipo, b.formato || 'csv'); } catch (e) { throw new HttpError(400, e.message); }
    return new Response(arch.contenido, { headers: {
      'Content-Type': arch.mime, 'Content-Disposition': `attachment; filename="${b.tipo}_${res.semilla}.${arch.extension}"`, 'Cache-Control': 'no-store',
    } });
  }
  if (ruta === '/faker/cargar' && metodo === 'POST') return cargarFaker(env, yo, await leerJson(request), request);
  if (ruta === '/turnos' && metodo === 'GET') {
    exigir(yo, 'turno');
    const { limit, offset } = paginar(url, 30, 200);
    const filtro = puede(yo, 'turnos_todos') ? '' : 'WHERE t.usuario_id = ?';
    const st = env.DB.prepare(`SELECT t.*, u.nombre AS usuario,
        (SELECT COALESCE(SUM(total),0) FROM ventas v WHERE v.turno_id = t.id AND v.estado != 'cancelada') AS vendido,
        (SELECT COUNT(*) FROM ventas v WHERE v.turno_id = t.id AND v.estado != 'cancelada') AS tickets
        FROM turnos t JOIN usuarios u ON u.id = t.usuario_id ${filtro} ORDER BY t.id DESC LIMIT ? OFFSET ?`);
    const { results } = await (filtro ? st.bind(yo.id, limit, offset) : st.bind(limit, offset)).all();
    return json(results);
  }
  if (partes[0] === 'turnos' && partes[1] && metodo === 'GET') {
    exigir(yo, 'turno');
    const c = await corteTurno(env, Number(partes[1]));
    if (c.turno.usuario_id !== yo.id && !puede(yo, 'turnos_todos')) throw new HttpError(403, 'No puedes ver este corte');
    return json(c);
  }

  // --- Productos ---
  if (ruta === '/productos' && metodo === 'GET') {
    exigir(yo, 'productos');
    const { limit, offset } = paginar(url, 50, 1000);
    const q = (url.searchParams.get('q') || '').trim();
    const cat = url.searchParams.get('categoria');
    const filtro = url.searchParams.get('filtro');
    const where = ['1=1'];
    const args = [];
    if (q) { where.push('(p.nombre LIKE ? OR p.codigo = ? OR p.sku LIKE ? OR p.plu = ?)'); args.push(`%${q}%`, q, `${q}%`, q); }
    if (cat) { where.push('p.categoria_id = ?'); args.push(Number(cat)); }
    if (filtro === 'bajo') where.push('p.inventariable = 1 AND p.activo = 1 AND p.stock <= p.stock_min');
    else if (filtro === 'agotado') where.push('p.inventariable = 1 AND p.activo = 1 AND p.stock <= 0');
    else if (filtro === 'inactivos') where.push('p.activo = 0');
    else where.push('p.activo = 1');
    const w = where.join(' AND ');
    const [filas, total] = await env.DB.batch([
      env.DB.prepare(`SELECT p.*, c.nombre AS categoria, v.nombre AS proveedor FROM productos p
        LEFT JOIN categorias c ON c.id = p.categoria_id LEFT JOIN proveedores v ON v.id = p.proveedor_id
        WHERE ${w} ORDER BY p.nombre LIMIT ? OFFSET ?`).bind(...args, limit, offset),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM productos p WHERE ${w}`).bind(...args),
    ]);
    return json({ productos: filas.results, total: total.results[0].n });
  }
  if (ruta === '/productos' && metodo === 'POST') {
    exigir(yo, 'productos');
    const b = await leerJson(request);
    const d = datosProducto(b);
    if (!d.codigo && b.generar_codigo) d.codigo = await siguienteCodigoInterno(env);
    const stockInicial = r3(numero(b.stock, 'Existencia inicial', { min: -1e9, max: 1e9 }) || 0);
    d.stock = stockInicial;
    try {
      const id = await insertarFila(env, 'productos', d);
      if (stockInicial) {
        await env.DB.prepare(`INSERT INTO kardex (producto_id, tipo, cantidad, stock_final, costo, referencia, usuario_id)
          VALUES (?, 'inicial', ?, ?, ?, 'Alta de producto', ?)`).bind(id, stockInicial, stockInicial, d.costo || 0, yo.id).run();
      }
      await auditar(env, yo, 'producto_creado', d.nombre, request);
      return json(await env.DB.prepare('SELECT * FROM productos WHERE id = ?').bind(id).first(), 201);
    } catch (e) { throw errorUnico(e); }
  }
  if (ruta === '/productos/importar' && metodo === 'POST') return importarProductos(env, yo, request);
  if (ruta === '/productos/exportar' && metodo === 'GET') {
    exigir(yo, 'productos');
    const { results } = await env.DB.prepare(`SELECT p.codigo, p.sku, p.plu, p.nombre, c.nombre AS categoria, p.unidad, p.precio, p.costo,
      p.precio_mayoreo, p.cantidad_mayoreo, p.iva, p.stock, p.stock_min, p.stock_max, p.inventariable, p.activo
      FROM productos p LEFT JOIN categorias c ON c.id = p.categoria_id ORDER BY p.nombre`).all();
    return new Response(csv(results, ['codigo', 'sku', 'plu', 'nombre', 'categoria', 'unidad', 'precio', 'costo', 'precio_mayoreo',
      'cantidad_mayoreo', 'iva', 'stock', 'stock_min', 'stock_max', 'inventariable', 'activo']), {
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="productos.csv"', 'Cache-Control': 'no-store' },
    });
  }
  if (partes[0] === 'productos' && partes[1] === 'codigo-interno' && metodo === 'GET') {
    exigir(yo, 'productos');
    return json({ codigo: await siguienteCodigoInterno(env) });
  }
  if (partes[0] === 'productos' && partes[1]) {
    const id = Number(partes[1]);
    if (partes[2] === 'kardex' && metodo === 'GET') {
      exigir(yo, 'inventario');
      const { results } = await env.DB.prepare(`SELECT k.*, u.nombre AS usuario FROM kardex k LEFT JOIN usuarios u ON u.id = k.usuario_id
        WHERE producto_id = ? ORDER BY k.id DESC LIMIT 200`).bind(id).all();
      return json(results);
    }
    if (metodo === 'GET') {
      exigir(yo, 'productos');
      const p = await env.DB.prepare('SELECT * FROM productos WHERE id = ?').bind(id).first();
      if (!p) throw new HttpError(404, 'Producto no encontrado');
      return json(p);
    }
    if (metodo === 'PUT') {
      exigir(yo, 'productos');
      const b = await leerJson(request);
      const antes = await env.DB.prepare('SELECT nombre, precio FROM productos WHERE id = ?').bind(id).first();
      if (!antes) throw new HttpError(404, 'Producto no encontrado');
      const d = datosProducto(b, true);
      try { await actualizarFila(env, 'productos', id, d); } catch (e) { throw errorUnico(e); }
      if (d.precio !== undefined && d.precio !== antes.precio) await auditar(env, yo, 'precio_cambiado', `${antes.nombre}: $${antes.precio} → $${d.precio}`, request);
      return json(await env.DB.prepare('SELECT * FROM productos WHERE id = ?').bind(id).first());
    }
    if (metodo === 'DELETE') {
      exigir(yo, 'productos');
      await actualizarFila(env, 'productos', id, { activo: 0 });
      await auditar(env, yo, 'producto_desactivado', String(id), request);
      return json({ ok: true });
    }
  }

  // --- Inventario ---
  if (ruta === '/inventario/ajuste' && metodo === 'POST') {
    exigir(yo, 'inventario');
    const b = await leerJson(request);
    const p = await env.DB.prepare('SELECT * FROM productos WHERE id = ?').bind(Number(b.producto_id)).first();
    if (!p) throw new HttpError(404, 'Producto no encontrado');
    const tipo = ['ajuste', 'merma', 'conteo', 'entrada'].includes(b.tipo) ? b.tipo : 'ajuste';
    let delta;
    if (tipo === 'conteo') delta = r3(numero(b.nuevo_stock, 'Existencia contada', { min: 0, requerido: true }) - p.stock);
    else delta = r3(numero(b.cantidad, 'Cantidad', { min: -1e9, max: 1e9, requerido: true }));
    if (tipo === 'merma' && delta > 0) delta = -delta;
    if (!esGranel(p.unidad) && !Number.isInteger(delta)) throw new HttpError(400, 'Este producto se maneja en cantidades enteras');
    const motivo = texto(b.motivo, 'Motivo', { max: 160 }) || tipo;
    await env.DB.batch([
      env.DB.prepare("UPDATE productos SET stock = stock + ?, actualizado = datetime('now') WHERE id = ?").bind(delta, p.id),
      env.DB.prepare(`INSERT INTO kardex (producto_id, tipo, cantidad, stock_final, costo, referencia, usuario_id)
        VALUES (?, ?, ?, (SELECT stock FROM productos WHERE id = ?), ?, ?, ?)`).bind(p.id, tipo, delta, p.id, p.costo, motivo, yo.id),
      sqlAuditar(env, yo, 'inventario_' + tipo, `${p.nombre}: ${delta > 0 ? '+' : ''}${delta} (${motivo})`, request),
    ]);
    return json(await env.DB.prepare('SELECT * FROM productos WHERE id = ?').bind(p.id).first());
  }
  if (ruta === '/inventario/resumen' && metodo === 'GET') {
    exigir(yo, 'inventario');
    const f = await env.DB.prepare(`SELECT COUNT(*) AS productos,
      COALESCE(SUM(CASE WHEN stock > 0 THEN stock * costo END),0) AS valor_costo,
      COALESCE(SUM(CASE WHEN stock > 0 THEN stock * precio END),0) AS valor_venta,
      SUM(CASE WHEN stock <= stock_min AND stock > 0 THEN 1 ELSE 0 END) AS bajo,
      SUM(CASE WHEN stock <= 0 THEN 1 ELSE 0 END) AS agotados
      FROM productos WHERE activo = 1 AND inventariable = 1`).first();
    return json({ ...f, valor_costo: r2(f.valor_costo), valor_venta: r2(f.valor_venta) });
  }
  if (ruta === '/compras' && metodo === 'POST') return registrarCompra(env, yo, request);
  if (ruta === '/compras' && metodo === 'GET') {
    exigir(yo, 'compras');
    const { limit, offset } = paginar(url, 30, 200);
    const { results } = await env.DB.prepare(`SELECT c.*, p.nombre AS proveedor, u.nombre AS usuario FROM compras c
      LEFT JOIN proveedores p ON p.id = c.proveedor_id JOIN usuarios u ON u.id = c.usuario_id ORDER BY c.id DESC LIMIT ? OFFSET ?`)
      .bind(limit, offset).all();
    return json(results.map((c) => ({ ...c, detalle: JSON.parse(c.detalle) })));
  }
  if (ruta === '/inventario/sugerido' && metodo === 'GET') {
    // Pedido sugerido: lo que está por debajo del mínimo, hasta el máximo.
    exigir(yo, 'compras');
    const { results } = await env.DB.prepare(`SELECT p.id, p.nombre, p.codigo, p.unidad, p.stock, p.stock_min, p.stock_max, p.costo,
      v.nombre AS proveedor, v.id AS proveedor_id,
      (SELECT COALESCE(SUM(i.cantidad - i.devuelto),0) FROM venta_items i JOIN ventas s ON s.id = i.venta_id
        WHERE i.producto_id = p.id AND s.estado != 'cancelada' AND s.fecha >= datetime('now','-30 days')) AS vendido_30d
      FROM productos p LEFT JOIN proveedores v ON v.id = p.proveedor_id
      WHERE p.activo = 1 AND p.inventariable = 1 AND p.stock <= p.stock_min ORDER BY v.nombre, p.nombre`).all();
    return json(results.map((r) => ({ ...r, sugerido: r3(Math.max((r.stock_max || r.stock_min * 2 || r.vendido_30d) - r.stock, 0)) })));
  }

  // --- Categorías ---
  if (ruta === '/categorias') {
    if (metodo === 'GET') return json((await env.DB.prepare(`SELECT c.*, (SELECT COUNT(*) FROM productos p WHERE p.categoria_id = c.id AND p.activo = 1) AS productos
      FROM categorias c ORDER BY orden, nombre`).all()).results);
    if (metodo === 'POST') {
      exigir(yo, 'productos');
      const b = await leerJson(request);
      try {
        const id = await insertarFila(env, 'categorias', datosCategoria(b));
        return json({ id }, 201);
      } catch (e) { throw errorUnico(e); }
    }
  }
  if (partes[0] === 'categorias' && partes[1]) {
    exigir(yo, 'productos');
    const id = Number(partes[1]);
    if (metodo === 'PUT') { try { await actualizarFila(env, 'categorias', id, datosCategoria(await leerJson(request))); } catch (e) { throw errorUnico(e); } return json({ ok: true }); }
    if (metodo === 'DELETE') { await env.DB.prepare('DELETE FROM categorias WHERE id = ?').bind(id).run(); return json({ ok: true }); }
  }

  // --- Proveedores ---
  if (ruta === '/proveedores') {
    if (metodo === 'GET') {
      if (!puede(yo, 'productos') && !puede(yo, 'proveedores')) exigir(yo, 'proveedores');
      return json((await env.DB.prepare(`SELECT v.*, (SELECT COUNT(*) FROM productos p WHERE p.proveedor_id = v.id AND p.activo = 1) AS productos
        FROM proveedores v WHERE activo = 1 ORDER BY nombre`).all()).results);
    }
    if (metodo === 'POST') {
      exigir(yo, 'proveedores');
      const id = await insertarFila(env, 'proveedores', datosProveedor(await leerJson(request)));
      return json({ id }, 201);
    }
  }
  if (partes[0] === 'proveedores' && partes[1]) {
    exigir(yo, 'proveedores');
    const id = Number(partes[1]);
    if (metodo === 'PUT') { await actualizarFila(env, 'proveedores', id, datosProveedor(await leerJson(request))); return json({ ok: true }); }
    if (metodo === 'DELETE') { await actualizarFila(env, 'proveedores', id, { activo: 0 }); return json({ ok: true }); }
  }

  // --- Clientes ---
  if (ruta === '/clientes') {
    exigir(yo, 'clientes_ver');
    if (metodo === 'GET') {
      const q = (url.searchParams.get('q') || '').trim();
      const { limit, offset } = paginar(url, 30, 500);
      const filtro = url.searchParams.get('filtro');
      const where = ['activo = 1'];
      const args = [];
      if (q) { where.push('(nombre LIKE ? OR telefono LIKE ? OR email LIKE ? OR rfc LIKE ?)'); args.push(`%${q}%`, `%${q.replace(/\D/gu, '') || q}%`, `%${q}%`, `${q}%`); }
      if (filtro === 'deudores') where.push('saldo > 0');
      const { results } = await env.DB.prepare(`SELECT * FROM clientes WHERE ${where.join(' AND ')} ORDER BY nombre LIMIT ? OFFSET ?`)
        .bind(...args, limit, offset).all();
      return json(results);
    }
    if (metodo === 'POST') {
      exigir(yo, 'clientes_crear');
      const b = await leerJson(request);
      const d = datosCliente(b, puede(yo, 'clientes_editar'));
      try {
        const id = await insertarFila(env, 'clientes', d);
        return json(await env.DB.prepare('SELECT * FROM clientes WHERE id = ?').bind(id).first(), 201);
      } catch (e) { throw errorUnico(e); }
    }
  }
  if (partes[0] === 'clientes' && partes[1]) {
    const id = Number(partes[1]);
    if (partes[2] === 'abono' && metodo === 'POST') return abonar(env, yo, id, request);
    if (metodo === 'GET') {
      exigir(yo, 'clientes_ver');
      const c = await env.DB.prepare('SELECT * FROM clientes WHERE id = ?').bind(id).first();
      if (!c) throw new HttpError(404, 'Cliente no encontrado');
      const [ventas, abonos, stats] = await env.DB.batch([
        env.DB.prepare(`SELECT id, fecha, total, estado, articulos FROM ventas WHERE cliente_id = ? ORDER BY id DESC LIMIT 50`).bind(id),
        env.DB.prepare(`SELECT a.*, u.nombre AS usuario FROM abonos a JOIN usuarios u ON u.id = a.usuario_id WHERE cliente_id = ? ORDER BY a.id DESC LIMIT 50`).bind(id),
        env.DB.prepare(`SELECT COUNT(*) AS compras, COALESCE(SUM(total),0) AS gastado, MAX(fecha) AS ultima FROM ventas WHERE cliente_id = ? AND estado != 'cancelada'`).bind(id),
      ]);
      return json({ ...c, ventas: ventas.results, abonos: abonos.results, estadisticas: stats.results[0] });
    }
    if (metodo === 'PUT') {
      exigir(yo, 'clientes_editar');
      try { await actualizarFila(env, 'clientes', id, datosCliente(await leerJson(request), true, true)); } catch (e) { throw errorUnico(e); }
      return json(await env.DB.prepare('SELECT * FROM clientes WHERE id = ?').bind(id).first());
    }
    if (metodo === 'DELETE') {
      exigir(yo, 'clientes_editar');
      await actualizarFila(env, 'clientes', id, { activo: 0 });
      return json({ ok: true });
    }
  }

  // --- Promociones ---
  if (ruta === '/promociones') {
    exigir(yo, 'promociones');
    if (metodo === 'GET') {
      return json((await env.DB.prepare(`SELECT pr.*, p.nombre AS producto, c.nombre AS categoria FROM promociones pr
        LEFT JOIN productos p ON p.id = pr.producto_id LEFT JOIN categorias c ON c.id = pr.categoria_id ORDER BY pr.id DESC`).all()).results);
    }
    if (metodo === 'POST') {
      const id = await insertarFila(env, 'promociones', datosPromo(await leerJson(request)));
      await auditar(env, yo, 'promocion_creada', String(id), request);
      return json({ id }, 201);
    }
  }
  if (partes[0] === 'promociones' && partes[1]) {
    exigir(yo, 'promociones');
    const id = Number(partes[1]);
    if (metodo === 'PUT') { await actualizarFila(env, 'promociones', id, datosPromo(await leerJson(request))); return json({ ok: true }); }
    if (metodo === 'DELETE') { await env.DB.prepare('DELETE FROM promociones WHERE id = ?').bind(id).run(); return json({ ok: true }); }
  }

  // --- Reportes ---
  if (ruta === '/reportes/dashboard' && metodo === 'GET') return dashboard(env, yo, url);
  if (ruta === '/reportes/ventas.csv' && metodo === 'GET') {
    exigir(yo, 'reportes');
    const cfg = await leerConfig(env);
    const r = rangoUtc(url.searchParams.get('desde'), url.searchParams.get('hasta'), cfg);
    const off = `${offsetHoras(cfg)} hours`;
    const { results } = await env.DB.prepare(`SELECT printf('%06d', v.id) AS folio, datetime(v.fecha, ?) AS fecha, u.nombre AS cajero,
      t.caja, c.nombre AS cliente, i.codigo, i.nombre AS producto, i.cantidad, i.unidad, i.precio, i.descuento, i.total, i.costo * i.cantidad AS costo,
      i.devuelto, v.estado FROM venta_items i JOIN ventas v ON v.id = i.venta_id JOIN usuarios u ON u.id = v.usuario_id
      LEFT JOIN turnos t ON t.id = v.turno_id LEFT JOIN clientes c ON c.id = v.cliente_id
      WHERE v.fecha >= ? AND v.fecha < ? ORDER BY v.id, i.id LIMIT 50000`).bind(off, r.ini, r.fin).all();
    return new Response(csv(results, ['folio', 'fecha', 'cajero', 'caja', 'cliente', 'codigo', 'producto', 'cantidad', 'unidad', 'precio',
      'descuento', 'total', 'costo', 'devuelto', 'estado']), {
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="ventas_${r.desde}_${r.hasta}.csv"`, 'Cache-Control': 'no-store' },
    });
  }

  // --- Usuarios ---
  if (ruta === '/usuarios') {
    exigir(yo, 'usuarios');
    if (metodo === 'GET') return json((await env.DB.prepare("SELECT * FROM usuarios WHERE usuario <> 'simulador' ORDER BY activo DESC, nombre").all()).results.map(usuarioPublico));
    if (metodo === 'POST') {
      const b = await leerJson(request);
      const rol = ROLES.includes(b.rol) ? b.rol : 'cajero';
      validarPassword(b.password);
      const pin = b.pin ? validarPin(b.pin) : null;
      try {
        const id = await insertarFila(env, 'usuarios', {
          nombre: texto(b.nombre, 'Nombre', { max: 80, requerido: true }),
          usuario: validarUsuario(b.usuario), rol,
          pass_hash: await hashSecreto(b.password), pin_hash: pin ? await hashSecreto(pin) : null,
        });
        await auditar(env, yo, 'usuario_creado', `${b.usuario} (${rol})`, request);
        return json({ id }, 201);
      } catch (e) { throw errorUnico(e); }
    }
  }
  if (partes[0] === 'usuarios' && partes[1]) {
    exigir(yo, 'usuarios');
    const id = Number(partes[1]);
    const u = await env.DB.prepare('SELECT * FROM usuarios WHERE id = ?').bind(id).first();
    if (!u) throw new HttpError(404, 'Usuario no encontrado');
    if (metodo === 'PUT') {
      const b = await leerJson(request);
      const d = {};
      if (b.nombre !== undefined) d.nombre = texto(b.nombre, 'Nombre', { max: 80, requerido: true });
      if (b.rol !== undefined) { if (!ROLES.includes(b.rol)) throw new HttpError(400, 'Rol inválido'); d.rol = b.rol; }
      if (b.activo !== undefined) d.activo = b.activo ? 1 : 0;
      if (b.password) { validarPassword(b.password); d.pass_hash = await hashSecreto(b.password); }
      if (b.pin) d.pin_hash = await hashSecreto(validarPin(b.pin));
      if (b.quitar_pin) d.pin_hash = null;
      if (b.quitar_2fa) { d.totp_secreto = null; d.totp_pendiente = null; }
      if ((d.rol && d.rol !== 'admin') || d.activo === 0) {
        if (u.rol === 'admin') {
          const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM usuarios WHERE rol = 'admin' AND activo = 1 AND id != ?").bind(id).first();
          if (!n.n) throw new HttpError(409, 'Debe quedar al menos un administrador activo');
        }
      }
      if (d.pass_hash || d.activo === 0 || d.rol || b.quitar_2fa) {
        await env.DB.prepare('UPDATE usuarios SET version_token = version_token + 1 WHERE id = ?').bind(id).run();
      }
      await actualizarFila(env, 'usuarios', id, d);
      await auditar(env, yo, 'usuario_editado', `${u.usuario}: ${Object.keys(d).filter((k) => !k.includes('hash')).join(', ')}${d.pass_hash ? ' contraseña' : ''}${d.pin_hash ? ' PIN' : ''}${b.quitar_2fa ? ' quitó 2FA' : ''}`, request);
      return json({ ok: true });
    }
  }

  // --- Configuración ---
  if (ruta === '/config') {
    if (metodo === 'GET') { exigir(yo, 'config'); return json(await leerConfig(env)); }
    if (metodo === 'PUT') {
      exigir(yo, 'config');
      const b = await leerJson(request);
      const stmts = [];
      for (const [k, v] of Object.entries(b)) {
        if (!(k in CONFIG_DEFAULT) || CONFIG_PRIVADA.has(k)) continue;
        const valor = validarConfig(k, v);
        stmts.push(env.DB.prepare('INSERT INTO config (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor').bind(k, valor));
      }
      if (stmts.length) await env.DB.batch([...stmts, sqlAuditar(env, yo, 'config', Object.keys(b).join(', '), request)]);
      return json(await leerConfig(env));
    }
  }

  // --- Auditoría y respaldo ---
  if (ruta === '/auditoria' && metodo === 'GET') {
    exigir(yo, 'auditoria');
    const { limit, offset } = paginar(url, 100, 500);
    const { results } = await env.DB.prepare(`SELECT a.*, u.nombre AS usuario FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id
      ORDER BY a.id DESC LIMIT ? OFFSET ?`).bind(limit, offset).all();
    return json(results);
  }
  if (ruta === '/respaldo' && metodo === 'GET') {
    exigir(yo, 'respaldo');
    const tablas = ['config', 'categorias', 'proveedores', 'productos', 'clientes', 'promociones', 'turnos', 'movimientos_caja', 'ventas',
      'venta_items', 'pagos', 'devoluciones', 'abonos', 'compras', 'kardex', 'cotizaciones', 'gastos'];
    const res = await env.DB.batch(tablas.map((t) => env.DB.prepare(`SELECT * FROM ${t}`)));
    const datos = Object.fromEntries(tablas.map((t, i) => [t, res[i].results]));
    datos.config = datos.config.filter((c) => !CONFIG_PRIVADA.has(c.clave));
    await auditar(env, yo, 'respaldo', null, request);
    return new Response(JSON.stringify({ version: 1, generado: new Date().toISOString(), datos }), {
      headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="respaldo-pos-${new Date().toISOString().slice(0, 10)}.json"`, 'Cache-Control': 'no-store' },
    });
  }

  throw new HttpError(404, 'Ruta no encontrada');
}

// ======================================================================
function permisosDe(u) {
  const todos = ['vender', 'turno', 'clientes_ver', 'clientes_crear', 'abonos', 'ventas_ver', 'cancelar', 'devoluciones', 'cambiar_precio',
    'productos', 'inventario', 'compras', 'proveedores', 'promociones', 'reportes', 'clientes_editar', 'turnos_todos', 'usuarios',
    'config', 'auditoria', 'respaldo', 'gastos'];
  return todos.filter((p) => puede(u, p));
}

function tiendaPublica(cfg) {
  const claves = ['tienda_nombre', 'tienda_rfc', 'tienda_direccion', 'tienda_telefono', 'ticket_pie', 'ticket_ancho', 'moneda',
    'zona_horaria', 'puntos_pct', 'puntos_valor', 'desc_max_cajero', 'desc_max_gerente', 'bascula_prefijo', 'bascula_modo', 'cajas',
    'denominaciones', 'requerir_turno', 'meta_diaria', 'tope_efectivo', 'pago_clabe', 'pago_banco', 'pago_titular', 'categorias_gasto'];
  return Object.fromEntries(claves.map((k) => [k, cfg[k]]));
}

function validarUsuario(v) {
  const u = texto(v, 'Usuario', { max: 40, requerido: true }).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/u.test(u)) throw new HttpError(400, 'El usuario solo admite letras, números, punto y guion (mín. 3)');
  return u;
}
function validarPassword(p) {
  if (typeof p !== 'string' || p.length < 8) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres');
  if (p.length > 128) throw new HttpError(400, 'Contraseña demasiado larga');
}
function validarPin(p) {
  const s = String(p);
  if (!/^\d{4,8}$/u.test(s)) throw new HttpError(400, 'El PIN son de 4 a 8 dígitos');
  if (/^(\d)\1+$/u.test(s) || '0123456789'.includes(s) || '9876543210'.includes(s)) throw new HttpError(400, 'Ese PIN es demasiado fácil de adivinar');
  return s;
}

function datosCategoria(b) {
  const color = texto(b.color, 'Color', { max: 9 }) || '#2563eb';
  if (!/^#[0-9a-f]{6}$/iu.test(color)) throw new HttpError(400, 'Color inválido');
  return {
    nombre: texto(b.nombre, 'Nombre', { max: 60, requerido: true }), color,
    emoji: texto(b.emoji, 'Emoji', { max: 8 }) || '🛒', orden: numero(b.orden, 'Orden', { entero: true }) || 0,
  };
}
function datosProveedor(b) {
  return {
    nombre: texto(b.nombre, 'Nombre', { max: 120, requerido: true }), contacto: texto(b.contacto, 'Contacto', { max: 120 }),
    telefono: texto(b.telefono, 'Teléfono', { max: 30 }), email: texto(b.email, 'Correo', { max: 120 }),
    rfc: texto(b.rfc, 'RFC', { max: 13 }), notas: texto(b.notas, 'Notas', { max: 500 }),
  };
}
function datosCliente(b, editarCredito, parcial = false) {
  const d = {
    nombre: texto(b.nombre, 'Nombre', { max: 120, requerido: true }), telefono: telefono(b.telefono),
    email: texto(b.email, 'Correo', { max: 120 }), rfc: texto(b.rfc, 'RFC', { max: 13 })?.toUpperCase() ?? null,
    direccion: texto(b.direccion, 'Dirección', { max: 300 }), notas: texto(b.notas, 'Notas', { max: 500 }),
  };
  if (d.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(d.email)) throw new HttpError(400, 'Correo inválido');
  if (editarCredito && b.limite_credito !== undefined) d.limite_credito = r2(numero(b.limite_credito, 'Límite de crédito', { min: 0, max: 10_000_000 }) || 0);
  if (parcial) for (const k of Object.keys(d)) if (b[k] === undefined && k !== 'nombre') delete d[k];
  return d;
}
function datosPromo(b) {
  const tipo = b.tipo === 'nxm' ? 'nxm' : 'porcentaje';
  const alcance = ['producto', 'categoria', 'todo'].includes(b.alcance) ? b.alcance : 'producto';
  const d = {
    nombre: texto(b.nombre, 'Nombre', { max: 80, requerido: true }), tipo, alcance,
    valor: tipo === 'porcentaje' ? numero(b.valor, 'Porcentaje', { min: 0.1, max: 100, requerido: true }) : 0,
    lleva: tipo === 'nxm' ? numero(b.lleva, 'Lleva', { min: 2, max: 100, entero: true, requerido: true }) : null,
    paga: tipo === 'nxm' ? numero(b.paga, 'Paga', { min: 1, max: 99, entero: true, requerido: true }) : null,
    producto_id: alcance === 'producto' ? numero(b.producto_id, 'Producto', { entero: true, requerido: true }) : null,
    categoria_id: alcance === 'categoria' ? numero(b.categoria_id, 'Categoría', { entero: true, requerido: true }) : null,
    inicio: /^\d{4}-\d{2}-\d{2}$/u.test(b.inicio || '') ? b.inicio : null,
    fin: /^\d{4}-\d{2}-\d{2}$/u.test(b.fin || '') ? b.fin : null,
    activa: b.activa === false ? 0 : 1,
  };
  if (tipo === 'nxm' && d.paga >= d.lleva) throw new HttpError(400, 'En un NxM se paga menos de lo que se lleva (ej. 3x2)');
  return d;
}

async function verificarCodigo(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  const p = new Uint8Array(x); const q = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < p.length; i++) d |= p[i] ^ q[i];
  return d === 0;
}

async function setup(env, request) {
  await verificarBloqueo(env, [`ip:${ipCliente(request)}`]);
  const f = await env.DB.prepare('SELECT COUNT(*) AS n FROM usuarios').first();
  if (f.n > 0) throw new HttpError(409, 'El sistema ya está configurado');
  const b = await leerJson(request);
  if (env.SETUP_TOKEN && !(await verificarCodigo(String(b.codigo || ''), env.SETUP_TOKEN))) {
    await registrarFallo(env, [[`ip:${ipCliente(request)}`, LOGIN_MAX]]);
    throw new HttpError(403, 'Código de instalación incorrecto');
  }
  validarPassword(b.password);
  const pin = b.pin ? validarPin(b.pin) : null;
  const usuario = validarUsuario(b.usuario);
  const stmts = [
    env.DB.prepare(`INSERT INTO usuarios (nombre, usuario, rol, pass_hash, pin_hash) SELECT ?, ?, 'admin', ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM usuarios)`)
      .bind(texto(b.nombre, 'Tu nombre', { max: 80, requerido: true }), usuario, await hashSecreto(b.password), pin ? await hashSecreto(pin) : null),
  ];
  const tienda = texto(b.tienda, 'Nombre de la tienda', { max: 80 });
  if (tienda) stmts.push(env.DB.prepare("INSERT INTO config (clave, valor) VALUES ('tienda_nombre', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor").bind(tienda));
  await env.DB.batch(stmts);
  const u = await env.DB.prepare('SELECT * FROM usuarios WHERE usuario = ?').bind(usuario).first();
  if (!u || u.rol !== 'admin') throw new HttpError(409, 'El sistema ya está configurado');
  if (b.demo) await cargarDemo(env, u);
  await auditar(env, u, 'setup', b.demo ? 'con catálogo de ejemplo' : null, request);
  return json({ usuario: usuarioPublico(u) }, 201, { 'Set-Cookie': cookieSesion(request, await crearToken(env, u)) });
}

async function cargarDemo(env, admin) {
  const { categorias, proveedores, productos, clientes, promociones } = datosDemo();
  const db = env.DB;
  const st = [];
  categorias.forEach((c, i) => st.push(db.prepare('INSERT OR IGNORE INTO categorias (nombre, emoji, color, orden) VALUES (?, ?, ?, ?)').bind(c.nombre, c.emoji, c.color, i)));
  proveedores.forEach((p) => st.push(db.prepare('INSERT INTO proveedores (nombre, contacto, telefono) VALUES (?, ?, ?)').bind(p.nombre, p.contacto, p.telefono)));
  await db.batch(st);
  const cats = new Map((await db.prepare('SELECT id, nombre FROM categorias').all()).results.map((c) => [c.nombre, c.id]));
  const provs = new Map((await db.prepare('SELECT id, nombre FROM proveedores').all()).results.map((c) => [c.nombre, c.id]));
  const st2 = [];
  for (const p of productos) {
    st2.push(db.prepare(`INSERT OR IGNORE INTO productos (codigo, plu, nombre, categoria_id, proveedor_id, unidad, precio, costo, precio_mayoreo,
      cantidad_mayoreo, iva, stock, stock_min, stock_max, emoji, favorito, inventariable) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(p.codigo, p.plu ?? null, p.nombre, cats.get(p.categoria) ?? null, provs.get(p.proveedor) ?? null, p.unidad, p.precio, p.costo,
        p.precio_mayoreo ?? null, p.cantidad_mayoreo ?? null, p.iva, p.stock, p.stock_min, p.stock_max, p.emoji, p.favorito ? 1 : 0,
        p.inventariable === false ? 0 : 1));
  }
  for (const c of clientes) {
    st2.push(db.prepare('INSERT OR IGNORE INTO clientes (nombre, telefono, email, limite_credito, puntos) VALUES (?, ?, ?, ?, ?)')
      .bind(c.nombre, c.telefono, c.email, c.limite_credito, c.puntos));
  }
  await db.batch(st2);
  const ids = new Map((await db.prepare('SELECT id, nombre FROM productos').all()).results.map((p) => [p.nombre, p.id]));
  const st3 = promociones.map((p) => db.prepare(`INSERT INTO promociones (nombre, tipo, valor, lleva, paga, alcance, producto_id, categoria_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(p.nombre, p.tipo, p.valor ?? 0, p.lleva ?? null, p.paga ?? null, p.alcance,
    p.producto ? ids.get(p.producto) ?? null : null, p.categoria ? cats.get(p.categoria) ?? null : null));
  st3.push(db.prepare(`INSERT INTO kardex (producto_id, tipo, cantidad, stock_final, costo, referencia, usuario_id)
      SELECT id, 'inicial', stock, stock, costo, 'Catálogo de ejemplo', ? FROM productos WHERE inventariable = 1`).bind(admin.id));
  await db.batch(st3);
}

async function importarProductos(env, yo, request) {
  exigir(yo, 'productos');
  const b = await leerJson(request);
  const filas = Array.isArray(b.productos) ? b.productos : [];
  if (!filas.length) throw new HttpError(400, 'No hay productos para importar');
  if (filas.length > 5000) throw new HttpError(400, 'Máximo 5,000 productos por importación');
  const cats = new Map((await env.DB.prepare('SELECT id, nombre FROM categorias').all()).results.map((c) => [c.nombre.toLowerCase(), c.id]));
  const nuevasCats = [...new Set(filas.map((f) => String(f.categoria || '').trim()).filter((c) => c && !cats.has(c.toLowerCase())))];
  if (nuevasCats.length) {
    await env.DB.batch(nuevasCats.map((c) => env.DB.prepare('INSERT OR IGNORE INTO categorias (nombre) VALUES (?)').bind(c.slice(0, 60))));
    for (const c of (await env.DB.prepare('SELECT id, nombre FROM categorias').all()).results) cats.set(c.nombre.toLowerCase(), c.id);
  }
  const errores = [];
  const stmts = [];
  let creados = 0; let actualizados = 0;
  const existentes = new Map((await env.DB.prepare('SELECT id, codigo, sku FROM productos').all()).results.flatMap((p) => [
    ...(p.codigo ? [[`c:${p.codigo}`, p.id]] : []), ...(p.sku ? [[`s:${String(p.sku).toLowerCase()}`, p.id]] : []),
  ]));
  const vistos = new Set();
  filas.forEach((f, i) => {
    try {
      const limpio = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== ''));
      const base = {
        ...limpio,
        categoria_id: limpio.categoria ? cats.get(String(limpio.categoria).trim().toLowerCase()) : undefined,
        iva: limpio.iva === undefined ? undefined : (Number(limpio.iva) > 1 ? Number(limpio.iva) / 100 : Number(limpio.iva)),
        inventariable: limpio.inventariable === undefined ? undefined : !['0', 'no', 'false'].includes(String(limpio.inventariable).toLowerCase()),
        activo: undefined, stock: undefined,
      };
      const codigo = limpio.codigo ? String(limpio.codigo).trim() : null;
      const sku = limpio.sku ? String(limpio.sku).trim().toLowerCase() : null;
      const clave = codigo ? `c:${codigo}` : sku ? `s:${sku}` : null;
      if (clave && vistos.has(clave)) throw new HttpError(400, 'Código o SKU repetido dentro del archivo');
      if (clave) vistos.add(clave);
      const id = (codigo && existentes.get(`c:${codigo}`)) || (sku && existentes.get(`s:${sku}`));
      const stock = limpio.stock === undefined ? null : r3(numero(limpio.stock, 'Existencia'));
      if (id) {
        const d = datosProducto(base, true);
        const claves = Object.keys(d);
        if (claves.length) {
          stmts.push(env.DB.prepare(`UPDATE productos SET ${claves.map((k) => `${k} = ?`).join(', ')}, activo = 1, actualizado = datetime('now') WHERE id = ?`)
            .bind(...claves.map((k) => d[k]), id));
        }
        if (stock !== null) {
          stmts.push(env.DB.prepare(`INSERT INTO kardex (producto_id, tipo, cantidad, stock_final, costo, referencia, usuario_id)
            SELECT id, 'conteo', ? - stock, ?, costo, 'Importación CSV', ? FROM productos WHERE id = ?`).bind(stock, stock, yo.id, id));
          stmts.push(env.DB.prepare('UPDATE productos SET stock = ? WHERE id = ?').bind(stock, id));
        }
        actualizados++;
      } else {
        const d = datosProducto(base);
        if (stock !== null) d.stock = stock;
        const claves = Object.keys(d);
        stmts.push(env.DB.prepare(`INSERT INTO productos (${claves.join(', ')}) VALUES (${claves.map(() => '?').join(', ')})`).bind(...claves.map((k) => d[k])));
        creados++;
      }
    } catch (e) {
      errores.push({ fila: i + 2, error: e.message });
    }
  });
  // Un solo lote: o se importa todo lo válido, o nada (evita importaciones a medias).
  if (stmts.length) {
    try { await env.DB.batch(stmts); } catch (e) {
      const err = errorUnico(e);
      throw err instanceof HttpError ? new HttpError(409, `${err.message}. No se importó nada; revisa el archivo.`) : err;
    }
  }
  await auditar(env, yo, 'importacion', `${creados} nuevos, ${actualizados} actualizados, ${errores.length} errores`, request);
  return json({ creados, actualizados, errores: errores.slice(0, 100) });
}

async function registrarCompra(env, yo, request) {
  exigir(yo, 'compras');
  const b = await leerJson(request);
  const items = Array.isArray(b.items) ? b.items : [];
  if (!items.length) throw new HttpError(400, 'Agrega productos a la entrada de mercancía');
  const ids = items.map((i) => Number(i.producto_id));
  const { results } = await env.DB.prepare(`SELECT * FROM productos WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
  const porId = new Map(results.map((p) => [p.id, p]));
  const proveedorId = b.proveedor_id ? Number(b.proveedor_id) : null;
  const factura = texto(b.factura, 'Factura', { max: 60 });
  const stmts = [];
  const detalle = [];
  let total = 0;
  for (const it of items) {
    const p = porId.get(Number(it.producto_id));
    if (!p) throw new HttpError(400, 'Producto no encontrado');
    const cant = r3(numero(it.cantidad, `Cantidad de ${p.nombre}`, { min: 0.001, max: 1e7, requerido: true }));
    if (!esGranel(p.unidad) && !Number.isInteger(cant)) throw new HttpError(400, `${p.nombre}: cantidad entera`);
    const costo = r2(numero(it.costo, `Costo de ${p.nombre}`, { min: 0, max: 1e7 }) ?? p.costo);
    // Costo promedio ponderado
    const stockPrevio = Math.max(p.stock, 0);
    const nuevoCosto = stockPrevio + cant > 0 ? r2((stockPrevio * p.costo + cant * costo) / (stockPrevio + cant)) : costo;
    const precioNuevo = it.precio_nuevo !== undefined && it.precio_nuevo !== null && it.precio_nuevo !== ''
      ? r2(numero(it.precio_nuevo, `Precio de ${p.nombre}`, { min: 0 })) : null;
    stmts.push(env.DB.prepare(`UPDATE productos SET stock = stock + ?, costo = ?, precio = COALESCE(?, precio),
      proveedor_id = COALESCE(?, proveedor_id), actualizado = datetime('now') WHERE id = ?`)
      .bind(cant, nuevoCosto, precioNuevo, proveedorId, p.id));
    stmts.push(env.DB.prepare(`INSERT INTO kardex (producto_id, tipo, cantidad, stock_final, costo, referencia, usuario_id)
      VALUES (?, 'compra', ?, (SELECT stock FROM productos WHERE id = ?), ?, ?, ?)`).bind(p.id, cant, p.id, costo, `Entrada ${factura || ''}`.trim(), yo.id));
    total += cant * costo;
    detalle.push({ producto_id: p.id, nombre: p.nombre, cantidad: cant, costo, precio_nuevo: precioNuevo });
  }
  stmts.push(env.DB.prepare('INSERT INTO compras (proveedor_id, factura, total, usuario_id, notas, detalle) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(proveedorId, factura, r2(total), yo.id, texto(b.notas, 'Notas', { max: 300 }), JSON.stringify(detalle)));
  stmts.push(sqlAuditar(env, yo, 'compra', `${detalle.length} productos, $${r2(total)}${factura ? ` (fact. ${factura})` : ''}`, request));
  await env.DB.batch(stmts);
  return json({ ok: true, total: r2(total), productos: detalle.length }, 201);
}

async function abonar(env, yo, id, request) {
  return json(await aplicarAbono(env, yo, id, await leerJson(request), request));
}

/** Registra un abono a la cuenta de crédito de un cliente (lo usan el POS y el bot de Telegram). */
export async function aplicarAbono(env, yo, id, b, request) {
  exigir(yo, 'abonos');
  const cfg = await leerConfig(env);
  const c = await env.DB.prepare('SELECT * FROM clientes WHERE id = ?').bind(id).first();
  if (!c) throw new HttpError(404, 'Cliente no encontrado');
  const monto = r2(numero(b.monto, 'Monto', { min: 0.01, max: 1e8, requerido: true }));
  if (monto > c.saldo + 0.009) throw new HttpError(400, `El cliente solo debe $${r2(c.saldo).toFixed(2)}`);
  const metodo = ['efectivo', 'tarjeta', 'transferencia'].includes(b.metodo) ? b.metodo : 'efectivo';
  const caja = String(b.caja || String(cfg.cajas).split(',')[0]).trim();
  // Sin caja indicada (p. ej. desde Telegram) el efectivo entra a cualquier caja abierta.
  const turno = await turnoAbierto(env, caja)
    || (b.caja ? null : await env.DB.prepare('SELECT * FROM turnos WHERE cerrado IS NULL ORDER BY id LIMIT 1').first());
  if (metodo === 'efectivo' && !turno) throw new HttpError(409, `Abre la ${caja} para recibir efectivo`, { requiere_turno: true });
  await env.DB.batch([
    env.DB.prepare('INSERT INTO abonos (cliente_id, monto, metodo, turno_id, usuario_id) VALUES (?, ?, ?, ?, ?)').bind(id, monto, metodo, turno?.id ?? null, yo.id),
    env.DB.prepare('UPDATE clientes SET saldo = MAX(saldo - ?, 0) WHERE id = ?').bind(monto, id),
    sqlAuditar(env, yo, 'abono', `${c.nombre}: $${monto} (${metodo})${request ? '' : ' desde Telegram'}`, request),
  ]);
  const cliente = await env.DB.prepare('SELECT * FROM clientes WHERE id = ?').bind(id).first();
  return { ...cliente, caja_abono: turno?.caja || null };
}

async function listarVentas(env, yo, url) {
  const cfg = await leerConfig(env);
  const todas = puede(yo, 'ventas_ver');
  const r = rangoUtc(url.searchParams.get('desde'), url.searchParams.get('hasta'), cfg);
  const { limit, offset } = paginar(url, 50, 500);
  const where = ['v.fecha >= ?', 'v.fecha < ?'];
  const args = [r.ini, r.fin];
  if (!todas) { where.push('v.usuario_id = ?'); args.push(yo.id); }
  const q = (url.searchParams.get('q') || '').trim();
  if (q) {
    const n = Number(q.replace(/\D/gu, ''));
    where.push('(v.id = ? OR c.nombre LIKE ? OR v.uid = ?)'); args.push(Number.isFinite(n) ? n : -1, `%${q}%`, q);
  }
  const estado = url.searchParams.get('estado');
  if (estado) { where.push('v.estado = ?'); args.push(estado); }
  const cajero = url.searchParams.get('cajero');
  if (cajero && todas) { where.push('v.usuario_id = ?'); args.push(Number(cajero)); }
  const w = where.join(' AND ');
  const [filas, tot] = await env.DB.batch([
    env.DB.prepare(`SELECT v.id, printf('%06d', v.id) AS folio, v.uid, v.fecha, v.total, v.articulos, v.estado, v.descuento, u.nombre AS cajero,
      c.nombre AS cliente, t.caja, (SELECT group_concat(DISTINCT metodo) FROM pagos WHERE venta_id = v.id) AS metodos
      FROM ventas v JOIN usuarios u ON u.id = v.usuario_id LEFT JOIN clientes c ON c.id = v.cliente_id LEFT JOIN turnos t ON t.id = v.turno_id
      WHERE ${w} ORDER BY v.id DESC LIMIT ? OFFSET ?`).bind(...args, limit, offset),
    env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN v.estado != 'cancelada' THEN v.total END),0) AS total
      FROM ventas v LEFT JOIN clientes c ON c.id = v.cliente_id WHERE ${w}`).bind(...args),
  ]);
  return json({ ventas: filas.results, total: tot.results[0].n, importe: r2(tot.results[0].total), desde: r.desde, hasta: r.hasta });
}

async function dashboard(env, yo, url) {
  exigir(yo, 'reportes');
  return json(await datosDashboard(env, url.searchParams.get('desde'), url.searchParams.get('hasta')));
}

/** KPIs y desgloses de ventas para un rango de fechas locales (lo usan el tablero y el bot de Telegram). */
export async function datosDashboard(env, desde, hasta) {
  const cfg = await leerConfig(env);
  const r = rangoUtc(desde, hasta, cfg);
  const off = `${offsetHoras(cfg)} hours`;
  const dias = Math.round((Date.parse(r.hasta) - Date.parse(r.desde)) / 86400_000) + 1;
  const prevIni = new Date(Date.parse(r.ini.replace(' ', 'T') + 'Z') - dias * 86400_000).toISOString().replace('T', ' ').slice(0, 19);
  const db = env.DB;
  const V = "v.estado != 'cancelada' AND v.fecha >= ? AND v.fecha < ?";
  const res = await db.batch([
    db.prepare(`SELECT COUNT(*) AS tickets, COALESCE(SUM(total),0) AS ventas, COALESCE(SUM(costo_total),0) AS costo,
      COALESCE(SUM(descuento),0) AS descuentos, COALESCE(SUM(impuestos),0) AS impuestos, COALESCE(SUM(articulos),0) AS articulos
      FROM ventas v WHERE ${V}`).bind(r.ini, r.fin),
    db.prepare(`SELECT COUNT(*) AS tickets, COALESCE(SUM(total),0) AS ventas FROM ventas v WHERE ${V}`).bind(prevIni, r.ini),
    db.prepare(`SELECT COALESCE(SUM(total),0) AS total, COUNT(*) AS n FROM devoluciones WHERE fecha >= ? AND fecha < ?`).bind(r.ini, r.fin),
    db.prepare(`SELECT date(v.fecha, ?) AS dia, COUNT(*) AS tickets, SUM(total) AS ventas, SUM(total - costo_total) AS utilidad
      FROM ventas v WHERE ${V} GROUP BY dia ORDER BY dia`).bind(off, r.ini, r.fin),
    db.prepare(`SELECT CAST(strftime('%H', v.fecha, ?) AS INTEGER) AS hora, COUNT(*) AS tickets, SUM(total) AS ventas
      FROM ventas v WHERE ${V} GROUP BY hora ORDER BY hora`).bind(off, r.ini, r.fin),
    db.prepare(`SELECT p.metodo, SUM(p.monto) AS total, COUNT(*) AS n FROM pagos p JOIN ventas v ON v.id = p.venta_id
      WHERE ${V} GROUP BY p.metodo ORDER BY total DESC`).bind(r.ini, r.fin),
    db.prepare(`SELECT COALESCE(c.nombre, 'Sin categoría') AS categoria, c.color, SUM(i.total) AS ventas, SUM(i.total - i.costo * i.cantidad) AS utilidad
      FROM venta_items i JOIN ventas v ON v.id = i.venta_id LEFT JOIN productos p ON p.id = i.producto_id LEFT JOIN categorias c ON c.id = p.categoria_id
      WHERE ${V} GROUP BY c.id ORDER BY ventas DESC`).bind(r.ini, r.fin),
    db.prepare(`SELECT i.producto_id, i.nombre, i.unidad, SUM(i.cantidad) AS cantidad, SUM(i.total) AS ventas, SUM(i.total - i.costo * i.cantidad) AS utilidad
      FROM venta_items i JOIN ventas v ON v.id = i.venta_id WHERE ${V} GROUP BY i.producto_id ORDER BY ventas DESC LIMIT 15`).bind(r.ini, r.fin),
    db.prepare(`SELECT u.nombre AS cajero, COUNT(*) AS tickets, SUM(total) AS ventas, AVG(total) AS promedio
      FROM ventas v JOIN usuarios u ON u.id = v.usuario_id WHERE ${V} GROUP BY u.id ORDER BY ventas DESC`).bind(r.ini, r.fin),
    db.prepare(`SELECT c.nombre, COUNT(*) AS compras, SUM(total) AS ventas FROM ventas v JOIN clientes c ON c.id = v.cliente_id
      WHERE ${V} GROUP BY c.id ORDER BY ventas DESC LIMIT 10`).bind(r.ini, r.fin),
    db.prepare(`SELECT id, nombre, stock, stock_min, unidad FROM productos WHERE activo = 1 AND inventariable = 1 AND stock <= stock_min
      ORDER BY (stock - stock_min) LIMIT 12`),
    db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total FROM ventas v WHERE v.estado = 'cancelada' AND v.fecha >= ? AND v.fecha < ?`).bind(r.ini, r.fin),
    db.prepare('SELECT COALESCE(SUM(saldo),0) AS cartera, COUNT(*) AS deudores FROM clientes WHERE saldo > 0 AND activo = 1'),
    db.prepare('SELECT COALESCE(SUM(monto),0) AS total, COUNT(*) AS n FROM gastos WHERE cancelado = 0 AND fecha >= ? AND fecha < ?').bind(r.ini, r.fin),
  ]);
  const k = res[0].results[0];
  const prev = res[1].results[0];
  const dev = res[2].results[0];
  const ventasNetas = r2(k.ventas - dev.total);
  const utilidad = r2(k.ventas - k.costo);
  const redondear = (rows) => rows.map((x) => Object.fromEntries(Object.entries(x).map(([a, b]) => [a, typeof b === 'number' && !Number.isInteger(b) ? r2(b) : b])));
  return {
    desde: r.desde, hasta: r.hasta,
    kpis: {
      ventas: r2(k.ventas), ventas_netas: ventasNetas, tickets: k.tickets, promedio: k.tickets ? r2(k.ventas / k.tickets) : 0,
      utilidad, margen: k.ventas ? r2(utilidad / k.ventas * 100) : 0, descuentos: r2(k.descuentos), impuestos: r2(k.impuestos),
      articulos: r3(k.articulos), devoluciones: r2(dev.total), devoluciones_n: dev.n,
      canceladas: res[11].results[0].n, canceladas_total: r2(res[11].results[0].total),
      ventas_previo: r2(prev.ventas), tickets_previo: prev.tickets,
      variacion: prev.ventas ? r2((k.ventas - prev.ventas) / prev.ventas * 100) : null,
      cartera: r2(res[12].results[0].cartera), deudores: res[12].results[0].deudores,
      gastos: r2(res[13].results[0].total), gastos_n: res[13].results[0].n,
      utilidad_neta: r2(utilidad - res[13].results[0].total),
    },
    por_dia: redondear(res[3].results), por_hora: redondear(res[4].results), por_metodo: redondear(res[5].results),
    por_categoria: redondear(res[6].results), top_productos: redondear(res[7].results), por_cajero: redondear(res[8].results),
    top_clientes: redondear(res[9].results), bajo_stock: res[10].results,
  };
}

/** Carga registros inventados al catálogo para probar la tienda (marcados como «Datos de prueba»). */
export async function cargarFaker(env, yo, b, request) {
  exigir(yo, 'config');
  const tipo = b.tipo;
  if (!['productos', 'clientes', 'proveedores'].includes(tipo)) throw new HttpError(400, 'Solo se pueden cargar productos, clientes o proveedores');
  const n = Math.floor(Number(b.cantidad));
  if (!(n >= 1 && n <= 500)) throw new HttpError(400, 'Carga de 1 a 500 registros a la vez');
  const { registros } = generarFaker(tipo, n);
  const db = env.DB;
  const stmts = [];
  if (tipo === 'productos') {
    for (const c of new Set(registros.map((r) => r.categoria))) {
      stmts.push(db.prepare('INSERT OR IGNORE INTO categorias (nombre) VALUES (?)').bind(c));
    }
  }
  const inicio = stmts.length;
  if (tipo === 'productos') {
    for (const r of registros) {
      stmts.push(db.prepare(`INSERT OR IGNORE INTO productos (codigo, nombre, descripcion, categoria_id, precio, costo, stock, stock_min)
        SELECT ?, ?, ?, (SELECT id FROM categorias WHERE nombre = ?), ?, ?, ?, ?`)
        .bind(r.codigo_barras, r.nombre, `[Prueba] ${r.descripcion}`.slice(0, 500), r.categoria, r2(r.precio), r2(r.precio * 0.7), r.stock, 5));
    }
  } else if (tipo === 'clientes') {
    for (const r of registros) {
      stmts.push(db.prepare('INSERT OR IGNORE INTO clientes (nombre, telefono, email, rfc, direccion, notas) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(r.nombre, r.telefono.replace(/\D/gu, ''), r.correo, r.rfc, r.direccion, 'Datos de prueba (generador)'));
    }
  } else {
    for (const r of registros) {
      stmts.push(db.prepare('INSERT INTO proveedores (nombre, contacto, telefono, email, notas) VALUES (?, ?, ?, ?, ?)')
        .bind(r.empresa, r.contacto, r.telefono, r.correo, `Datos de prueba (generador). ${r.direccion}`.slice(0, 500)));
    }
  }
  stmts.push(sqlAuditar(env, yo, 'faker_cargado', `${n} ${tipo} de prueba`, request));
  const res = await db.batch(stmts);
  const insertados = res.slice(inicio, -1).reduce((t, x) => t + (x.meta?.changes || 0), 0);
  return json({ ok: true, tipo, insertados });
}

// ---------- Cotizaciones ----------
async function rutasCotizaciones(env, yo, request, partes, metodo, url) {
  exigir(yo, 'vender');
  const db = env.DB;
  if (!partes[1] && metodo === 'POST') {
    const b = await leerJson(request);
    const cfg = await leerConfig(env);
    const c = resumenCotizacion(await cotizar(env, yo, b, cfg));
    const dias = Math.min(Math.max(Math.floor(Number(b.vigencia_dias) || 15), 1), 365);
    const cliente = b.cliente_id ? await db.prepare('SELECT id, nombre FROM clientes WHERE id = ?').bind(Number(b.cliente_id)).first() : null;
    const nombre = cliente?.nombre || texto(b.cliente_nombre, 'Cliente', { max: 120 }) || null;
    const datos = { items: b.items.map((i) => ({ producto_id: i.producto_id, cantidad: i.cantidad, descuento_pct: i.descuento_pct || 0 })), descuento_pct: Number(b.descuento_pct) || 0, resumen: c };
    const r = await db.prepare(`INSERT INTO cotizaciones (usuario_id, cliente_id, cliente_nombre, datos, total, vigencia, notas)
      VALUES (?, ?, ?, ?, ?, date('now', ?), ?) RETURNING id`)
      .bind(yo.id, cliente?.id || null, nombre, JSON.stringify(datos), c.total, `+${dias} days`, texto(b.notas, 'Notas', { max: 500 }) || null).first();
    return json(await leerCotizacion(env, r.id), 201);
  }
  if (!partes[1] && metodo === 'GET') {
    const estado = ['abierta', 'vendida', 'cancelada'].includes(url.searchParams.get('estado')) ? url.searchParams.get('estado') : 'abierta';
    const { results } = await db.prepare(`SELECT q.id, q.fecha, q.cliente_nombre, q.total, q.vigencia, q.estado, q.venta_id, u.nombre AS usuario,
        q.vigencia < date('now') AS vencida FROM cotizaciones q JOIN usuarios u ON u.id = q.usuario_id WHERE q.estado = ? ORDER BY q.id DESC LIMIT 200`).bind(estado).all();
    return json(results.map((q) => ({ ...q, folio: `C-${String(q.id).padStart(5, '0')}` })));
  }
  const id = Number(partes[1]);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, 'Cotización no encontrada');
  if (!partes[2] && metodo === 'GET') return json(await leerCotizacion(env, id));
  if (partes[2] === 'cancelar' && metodo === 'POST') {
    const r = await db.prepare("UPDATE cotizaciones SET estado = 'cancelada' WHERE id = ? AND estado = 'abierta'").bind(id).run();
    if (!r.meta.changes) throw new HttpError(409, 'Solo se cancelan cotizaciones abiertas');
    return json({ ok: true });
  }
  throw new HttpError(404, 'Ruta no encontrada');
}

async function leerCotizacion(env, id) {
  const q = await env.DB.prepare(`SELECT q.*, u.nombre AS usuario, c.telefono AS cliente_telefono FROM cotizaciones q JOIN usuarios u ON u.id = q.usuario_id
    LEFT JOIN clientes c ON c.id = q.cliente_id WHERE q.id = ?`).bind(id).first();
  if (!q) throw new HttpError(404, 'Cotización no encontrada');
  return { ...q, datos: JSON.parse(q.datos), folio: `C-${String(q.id).padStart(5, '0')}` };
}
