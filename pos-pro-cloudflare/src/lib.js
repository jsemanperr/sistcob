// Utilidades compartidas: respuestas HTTP, cifrado, sesiones y permisos.

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;

export const UNIDADES_GRANEL = new Set(['kg', 'g', 'l', 'm']);
export const esGranel = (unidad) => UNIDADES_GRANEL.has(unidad);

export const CABECERAS_SEGURIDAD = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), payment=(), usb=(self), serial=(self)',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
    "connect-src 'self'; font-src 'self' data:; manifest-src 'self'; worker-src 'self'; " +
    "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

export async function leerJson(request) {
  const tipo = request.headers.get('Content-Type') || '';
  if (!tipo.includes('application/json')) throw new HttpError(415, 'Se esperaba JSON');
  const texto = await request.text();
  if (texto.length > 2_000_000) throw new HttpError(413, 'Petición demasiado grande');
  try {
    return texto ? JSON.parse(texto) : {};
  } catch {
    throw new HttpError(400, 'JSON inválido');
  }
}

// ---- Validación ----
export function texto(v, campo, { max = 200, requerido = false } = {}) {
  if (v === undefined || v === null || String(v).trim() === '') {
    if (requerido) throw new HttpError(400, `Falta ${campo}`);
    return null;
  }
  const s = String(v).trim();
  if (s.length > max) throw new HttpError(400, `${campo} es demasiado largo (máx. ${max})`);
  return s;
}

export function numero(v, campo, { min = -Infinity, max = Infinity, requerido = false, entero = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (requerido) throw new HttpError(400, `Falta ${campo}`);
    return null;
  }
  const n = Number(v);
  if (!Number.isFinite(n)) throw new HttpError(400, `${campo} no es un número válido`);
  if (entero && !Number.isInteger(n)) throw new HttpError(400, `${campo} debe ser entero`);
  if (n < min || n > max) throw new HttpError(400, `${campo} fuera de rango`);
  return n;
}

// ---- Base64url / cifrado ----
const enc = new TextEncoder();
export function b64u(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}
export function deB64u(v) {
  const b = v.replaceAll('-', '+').replaceAll('_', '/');
  return Uint8Array.from(atob(b.padEnd(Math.ceil(b.length / 4) * 4, '=')), (c) => c.charCodeAt(0));
}
export function aleatorio(n = 32) {
  return b64u(crypto.getRandomValues(new Uint8Array(n)));
}

function igualSeguro(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

const ITERACIONES = 100_000;
export async function hashSecreto(secreto) {
  const sal = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(secreto, sal, ITERACIONES);
  return `pbkdf2$${ITERACIONES}$${b64u(sal)}$${b64u(hash)}`;
}
async function pbkdf2(secreto, sal, iter) {
  const clave = await crypto.subtle.importKey('raw', enc.encode(secreto), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: iter }, clave, 256));
}
export async function verificarSecreto(secreto, guardado) {
  if (!guardado || typeof secreto !== 'string') return false;
  const [alg, iter, sal, hash] = guardado.split('$');
  if (alg !== 'pbkdf2') return false;
  const calc = await pbkdf2(secreto, deB64u(sal), Number(iter));
  return igualSeguro(calc, deB64u(hash));
}

async function claveHmac(secreto) {
  return crypto.subtle.importKey('raw', enc.encode(secreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

// ---- Sesiones ----
export const COOKIE = 'pospro_sesion';
export const HORAS_SESION = 14;

export async function secretoSesion(env) {
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  const fila = await env.DB.prepare("SELECT valor FROM config WHERE clave='secreto_sesion'").first();
  if (fila) return fila.valor;
  const nuevo = aleatorio(48);
  await env.DB.prepare("INSERT OR IGNORE INTO config (clave, valor) VALUES ('secreto_sesion', ?)").bind(nuevo).run();
  const otra = await env.DB.prepare("SELECT valor FROM config WHERE clave='secreto_sesion'").first();
  return otra.valor;
}

export async function crearToken(env, usuario) {
  const carga = b64u(enc.encode(JSON.stringify({
    u: usuario.id, v: usuario.version_token, e: Math.floor(Date.now() / 1000) + HORAS_SESION * 3600,
  })));
  const firma = new Uint8Array(await crypto.subtle.sign('HMAC', await claveHmac(await secretoSesion(env)), enc.encode(carga)));
  return `${carga}.${b64u(firma)}`;
}

export async function leerToken(env, token) {
  if (!token || !token.includes('.')) return null;
  const [carga, firma] = token.split('.');
  try {
    const ok = await crypto.subtle.verify('HMAC', await claveHmac(await secretoSesion(env)), deB64u(firma), enc.encode(carga));
    if (!ok) return null;
    const datos = JSON.parse(new TextDecoder().decode(deB64u(carga)));
    if (datos.e < Date.now() / 1000) return null;
    return datos;
  } catch {
    return null;
  }
}

export function cookieSesion(request, token, maxAge = HORAS_SESION * 3600) {
  const seguro = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${seguro}`;
}

export function leerCookie(request, nombre) {
  const c = request.headers.get('Cookie') || '';
  for (const parte of c.split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nombre) return v.join('=');
  }
  return null;
}

// ---- Permisos ----
export const PERMISOS = {
  cajero: ['vender', 'turno', 'clientes_ver', 'clientes_crear', 'abonos', 'ventas_ver_propias'],
  gerente: [
    'vender', 'turno', 'clientes_ver', 'clientes_crear', 'abonos', 'ventas_ver_propias',
    'ventas_ver', 'cancelar', 'devoluciones', 'cambiar_precio', 'productos', 'inventario', 'compras',
    'proveedores', 'promociones', 'reportes', 'clientes_editar', 'turnos_todos', 'gastos',
  ],
  admin: ['*'],
};
export function puede(usuario, permiso) {
  if (!usuario) return false;
  const lista = PERMISOS[usuario.rol] || [];
  return lista.includes('*') || lista.includes(permiso);
}
export function exigir(usuario, permiso) {
  if (!usuario) throw new HttpError(401, 'Inicia sesión');
  if (!puede(usuario, permiso)) throw new HttpError(403, 'Tu usuario no tiene permiso para esto');
}

export function ipCliente(request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0].trim() || 'local';
}

export async function auditar(env, usuario, accion, detalle, request) {
  await env.DB.prepare('INSERT INTO auditoria (usuario_id, accion, detalle, ip) VALUES (?, ?, ?, ?)')
    .bind(usuario?.id ?? null, accion, detalle ? String(detalle).slice(0, 2000) : null, request ? ipCliente(request) : null)
    .run();
}
export function sqlAuditar(env, usuario, accion, detalle, request) {
  return env.DB.prepare('INSERT INTO auditoria (usuario_id, accion, detalle, ip) VALUES (?, ?, ?, ?)')
    .bind(usuario?.id ?? null, accion, detalle ? String(detalle).slice(0, 2000) : null, request ? ipCliente(request) : null);
}

// ---- Configuración ----
export const CONFIG_DEFAULT = {
  tienda_nombre: 'Mi Tienda',
  tienda_rfc: '',
  tienda_direccion: '',
  tienda_telefono: '',
  ticket_pie: '¡Gracias por su compra!',
  ticket_ancho: '80',
  moneda: 'MXN',
  zona_horaria: '-6',
  puntos_pct: '1',
  puntos_valor: '1',
  desc_max_cajero: '10',
  desc_max_gerente: '50',
  permitir_sin_stock: '1',
  requerir_turno: '1',
  bascula_prefijo: '20',
  bascula_modo: 'peso',
  cajas: 'Caja 1,Caja 2,Caja 3',
  denominaciones: '1000,500,200,100,50,20,10,5,2,1,0.5',
  tg_venta_minima: '2000',
  tg_resumen_diario: '1',
  tg_hora_resumen: '22',
  tg_alerta_venta: '1',
  tg_alerta_cancelacion: '1',
  tg_alerta_caja: '1',
  tg_alerta_stock: '1',
  tg_alerta_seguridad: '1',
  meta_diaria: '0',
  tope_efectivo: '0',
  categorias_gasto: 'Renta,Luz,Agua,Gas,Internet y teléfono,Sueldos,Gasolina,Mantenimiento,Limpieza,Papelería,Publicidad,Impuestos,Otros',
  pago_clabe: '',
  pago_banco: '',
  pago_titular: '',
  // Simulación de compras (ventas de prueba marcadas; se borran en Configuración o con /simulacion).
  sim_activa: '1',
  sim_pos: '1',
  sim_restaurante: '1',
  sim_hora_inicio: '9',
  sim_hora_fin: '22',
  sim_cada_min: '15',
  sim_cada_max: '40',
  sim_aviso_cada: '60',
  tg_alerta_simulacion: '1',
};
/** Valida y normaliza un valor de configuración; lanza HttpError 400 con un mensaje claro si no es válido. */
export function validarConfig(clave, v) {
  const t = String(v ?? '').trim();
  const mal = (m) => { throw new HttpError(400, m); };
  const num = (min, max, etq, entero = false) => {
    const n = Number(t);
    if (t === '' || !Number.isFinite(n) || n < min || n > max || (entero && !Number.isInteger(n))) mal(`${etq}: debe ser un número de ${min} a ${max}`);
    return String(n);
  };
  const largo = { tienda_nombre: 80, tienda_direccion: 200, tienda_telefono: 30, ticket_pie: 300 };
  if (clave in largo) {
    if (clave === 'tienda_nombre' && !t) mal('El nombre de la tienda no puede ir vacío');
    if (t.length > largo[clave]) mal(`Máximo ${largo[clave]} caracteres`);
    return t;
  }
  if (clave === 'tienda_rfc') {
    if (t && !/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/iu.test(t)) mal('El RFC no tiene un formato válido');
    return t.toUpperCase();
  }
  if (/^(permitir_sin_stock|requerir_turno|tg_resumen_diario|tg_alerta_\w+|sim_activa|sim_pos|sim_restaurante)$/u.test(clave)) {
    if (!['0', '1'].includes(t)) mal(`${clave}: debe ser 0 o 1`);
    return t;
  }
  switch (clave) {
    case 'ticket_ancho': if (!['58', '80', 'carta'].includes(t)) mal('Ancho de ticket no válido'); return t;
    case 'moneda': if (!/^[A-Z]{3}$/u.test(t)) mal('Moneda no válida'); return t;
    case 'bascula_modo': if (!['peso', 'precio'].includes(t)) mal('Modo de báscula no válido'); return t;
    case 'bascula_prefijo': if (!/^\d{1,2}$/u.test(t)) mal('El prefijo de báscula son 1 o 2 dígitos'); return t;
    case 'zona_horaria': return num(-12, 14, 'Zona horaria');
    case 'puntos_pct': return num(0, 100, 'Puntos por compra (%)');
    case 'puntos_valor': return num(0, 1000, 'Valor del punto');
    case 'desc_max_cajero': case 'desc_max_gerente': return num(0, 100, 'Descuento máximo (%)');
    case 'tg_venta_minima': return num(0, 10_000_000, 'Venta grande desde');
    case 'tg_hora_resumen': return num(0, 23, 'Hora del resumen', true);
    case 'meta_diaria': return num(0, 100_000_000, 'Meta de ventas del día');
    case 'tope_efectivo': return num(0, 100_000_000, 'Tope de efectivo en caja');
    case 'sim_hora_inicio': return num(0, 23, 'Simulación: hora de inicio', true);
    case 'sim_hora_fin': return num(1, 24, 'Simulación: hora de fin', true);
    case 'sim_cada_min': return num(5, 240, 'Simulación: mínimo de minutos entre ventas', true);
    case 'sim_cada_max': return num(5, 480, 'Simulación: máximo de minutos entre ventas', true);
    case 'sim_aviso_cada': return num(15, 1440, 'Simulación: minutos entre avisos de Telegram', true);
    case 'pago_clabe': {
      const c = t.replace(/\s/gu, '');
      if (c && !/^\d{18}$/u.test(c)) mal('La CLABE son 18 dígitos');
      return c;
    }
    case 'pago_banco': case 'pago_titular': if (t.length > 60) mal('Máximo 60 caracteres'); return t;
    case 'categorias_gasto': {
      const l = [...new Set(t.split(',').map((x) => x.trim()).filter(Boolean))];
      if (!l.length || l.length > 40 || l.some((x) => x.length > 40)) mal('Escribe de 1 a 40 categorías de gasto separadas por comas (máx. 40 letras cada una)');
      return l.join(',');
    }
    case 'cajas': {
      const l = [...new Set(t.split(',').map((x) => x.trim()).filter(Boolean))];
      if (!l.length || l.length > 30) mal('Escribe de 1 a 30 cajas separadas por comas');
      if (l.some((x) => x.length > 30)) mal('Cada nombre de caja debe tener máximo 30 caracteres');
      return l.join(',');
    }
    case 'denominaciones': {
      const l = t.split(',').map((x) => x.trim()).filter(Boolean).map(Number);
      if (!l.length || l.length > 20 || l.some((n) => !Number.isFinite(n) || n <= 0 || n > 100000)) mal('Las denominaciones deben ser números positivos separados por comas');
      return [...new Set(l)].sort((x, y) => y - x).join(',');
    }
    default: return t.slice(0, 500);
  }
}
export const CONFIG_PRIVADA = new Set(['secreto_sesion', 'telegram_token', 'telegram_secreto', 'telegram_huella', 'tg_ultimo_resumen', 'tg_tope_turno',
  'sim_prox_pos', 'sim_prox_rest', 'sim_ultimo_aviso', 'sim_pendiente']);

export async function leerConfig(env) {
  const { results } = await env.DB.prepare('SELECT clave, valor FROM config').all();
  const cfg = { ...CONFIG_DEFAULT };
  for (const f of results) if (!CONFIG_PRIVADA.has(f.clave)) cfg[f.clave] = f.valor;
  return cfg;
}

export function offsetHoras(cfg) {
  const n = Number(cfg.zona_horaria);
  return Number.isFinite(n) && n >= -12 && n <= 14 ? n : -6;
}
// Convierte una fecha local (YYYY-MM-DD) a límites UTC en formato SQLite.
export function rangoUtc(desde, hasta, cfg) {
  const off = offsetHoras(cfg);
  const valida = (s) => /^\d{4}-\d{2}-\d{2}$/u.test(s || '');
  const hoyLocal = new Date(Date.now() + off * 3600_000).toISOString().slice(0, 10);
  const d = valida(desde) ? desde : hoyLocal;
  const h = valida(hasta) ? hasta : d;
  const aUtc = (fecha, dias) => {
    const t = Date.parse(`${fecha}T00:00:00Z`) + dias * 86400_000 - off * 3600_000;
    return new Date(t).toISOString().replace('T', ' ').slice(0, 19);
  };
  return { desde: d, hasta: h, ini: aUtc(d, 0), fin: aUtc(h, 1) };
}

// ---- Verificación en dos pasos (TOTP, RFC 6238) ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes) {
  let bits = 0; let valor = 0; let s = '';
  for (const b of bytes) {
    valor = (valor << 8) | b; bits += 8;
    while (bits >= 5) { s += B32[(valor >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) s += B32[(valor << (5 - bits)) & 31];
  return s;
}
function deBase32(s) {
  const limpio = s.replace(/=+$/u, '').replace(/\s/gu, '').toUpperCase();
  let bits = 0; let valor = 0; const out = [];
  for (const c of limpio) {
    const i = B32.indexOf(c);
    if (i < 0) continue;
    valor = (valor << 5) | i; bits += 5;
    if (bits >= 8) { out.push((valor >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}
async function codigoTotp(secreto, contador) {
  const clave = await crypto.subtle.importKey('raw', deBase32(secreto), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const buf = new ArrayBuffer(8);
  new DataView(buf).setBigUint64(0, BigInt(contador));
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', clave, buf));
  const o = h[19] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, '0');
}
/** Devuelve el contador usado si el código es válido (±30 s) y no se ha usado antes; 0 si no. */
export async function verificarTotp(secreto, codigo, ultimo = 0) {
  const c = String(codigo || '').replace(/\D/gu, '');
  if (!secreto || c.length !== 6) return 0;
  const ahora = Math.floor(Date.now() / 30_000);
  for (const d of [0, -1, 1]) {
    const cont = ahora + d;
    if (cont <= ultimo) continue;
    if ((await codigoTotp(secreto, cont)) === c) return cont;
  }
  return 0;
}
export const nuevoSecretoTotp = () => base32(crypto.getRandomValues(new Uint8Array(20)));
export const codigoTotpPrueba = codigoTotp;

export const LOGIN_MAX = 5;
export const LOGIN_VENTANA = 15 * 60;
// ---------- Límite de intentos de login ----------
export async function verificarBloqueo(env, claves) {
  const ahora = Math.floor(Date.now() / 1000);
  for (const clave of claves) {
    const f = await env.DB.prepare('SELECT * FROM login_intentos WHERE clave = ?').bind(clave).first();
    if (f && f.bloqueado_hasta > ahora) {
      const min = Math.ceil((f.bloqueado_hasta - ahora) / 60);
      throw new HttpError(429, `Demasiados intentos. Espera ${min} min.`);
    }
  }
}
export async function registrarFallo(env, claves) {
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
export async function limpiarFallos(env, clave) {
  await env.DB.prepare('DELETE FROM login_intentos WHERE clave = ?').bind(clave).run();
}
