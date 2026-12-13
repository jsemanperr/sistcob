// Núcleo de la interfaz: API, utilidades, diálogos y enrutador.

export const estado = {
  usuario: null,
  permisos: [],
  tienda: {},
  caja: localStorage.getItem('pos_caja') || null,
  enLinea: navigator.onLine,
};

export const puede = (p) => estado.permisos.includes(p);

// ---------------- HTTP ----------------
export class ErrorApi extends Error {
  constructor(status, data) {
    super(data?.error || `Error ${status}`);
    this.status = status;
    this.data = data || {};
  }
}

export async function api(ruta, { method = 'GET', body, query } = {}) {
  let url = `/api${ruta}`;
  if (query) {
    const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    if ([...qs].length) url += `?${qs}`;
  }
  const opts = { method, headers: { 'X-POS': '1' }, credentials: 'same-origin' };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let r;
  try {
    r = await fetch(url, opts);
  } catch {
    throw new ErrorApi(0, { error: 'Sin conexión con el servidor' });
  }
  const tipo = r.headers.get('Content-Type') || '';
  const data = tipo.includes('application/json') ? await r.json().catch(() => ({})) : await r.text();
  if (!r.ok) {
    if (r.status === 401 && !ruta.startsWith('/auth/')) {
      window.dispatchEvent(new CustomEvent('pos:sesion-terminada'));
    }
    throw new ErrorApi(r.status, typeof data === 'object' ? data : { error: data });
  }
  return data;
}

export async function descargar(ruta, query) {
  const qs = query ? `?${new URLSearchParams(Object.entries(query).filter(([, v]) => v))}` : '';
  const r = await fetch(`/api${ruta}${qs}`, { credentials: 'same-origin' });
  if (!r.ok) throw new ErrorApi(r.status, await r.json().catch(() => ({})));
  const blob = await r.blob();
  const nombre = (r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/u)?.[1] || 'descarga';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nombre;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// ---------------- Utilidades ----------------
export const $ = (sel, raiz = document) => raiz.querySelector(sel);
export const $$ = (sel, raiz = document) => [...raiz.querySelectorAll(sel)];

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/gu, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
class Crudo { constructor(s) { this.s = s; } toString() { return this.s; } }
/** Marca HTML como seguro para que html`` no lo escape. */
export const crudo = (s) => new Crudo(s);
/** Plantilla que escapa todo lo interpolado (salvo crudo() o arreglos de crudo). */
export function html(partes, ...vals) {
  let s = partes[0];
  vals.forEach((v, i) => {
    if (v instanceof Crudo) s += v.s;
    else if (Array.isArray(v)) s += v.map((x) => (x instanceof Crudo ? x.s : esc(x))).join('');
    else if (v === false || v === null || v === undefined) s += '';
    else s += esc(v);
    s += partes[i + 1];
  });
  return new Crudo(s);
}

const fmtDinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
export const dinero = (n) => fmtDinero.format(Number(n) || 0);
export const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
export const GRANEL = new Set(['kg', 'g', 'l', 'm']);
export const esGranel = (u) => GRANEL.has(u);
export function cantidad(n, unidad) {
  const v = Number(n) || 0;
  if (esGranel(unidad)) return `${v.toLocaleString('es-MX', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} ${unidad}`;
  return `${v.toLocaleString('es-MX', { maximumFractionDigits: 3 })}${unidad && unidad !== 'pz' ? ` ${unidad}` : ''}`;
}
export const numeroFmt = (n, dec = 0) => (Number(n) || 0).toLocaleString('es-MX', { minimumFractionDigits: dec, maximumFractionDigits: dec });

const offset = () => Number(estado.tienda.zona_horaria ?? -6);
/** Convierte 'YYYY-MM-DD HH:MM:SS' (UTC de SQLite) a Date. */
export const deUtc = (s) => (s ? new Date(`${String(s).replace(' ', 'T')}Z`) : null);
function partesLocal(s) {
  const d = deUtc(s);
  if (!d) return null;
  return new Date(d.getTime() + offset() * 3600_000);
}
export function fecha(s, { hora = true } = {}) {
  const d = partesLocal(s);
  if (!d) return '';
  const p = (n) => String(n).padStart(2, '0');
  const f = `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  return hora ? `${f} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}` : f;
}
export function hoyLocal(dias = 0) {
  return new Date(Date.now() + offset() * 3600_000 + dias * 86400_000).toISOString().slice(0, 10);
}

export function debounce(fn, ms = 250) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

// ---------------- Avisos ----------------
export function toast(msg, tipo = 'ok', ms = 3200) {
  let cont = $('#toasts');
  if (!cont) { cont = document.createElement('div'); cont.id = 'toasts'; document.body.append(cont); }
  const t = document.createElement('div');
  t.className = `toast ${tipo}`;
  t.textContent = msg;
  t.setAttribute('role', tipo === 'error' ? 'alert' : 'status');
  cont.append(t);
  setTimeout(() => { t.classList.add('fuera'); setTimeout(() => t.remove(), 300); }, ms);
}
export function error(e) {
  console.error(e);
  toast(e?.message || 'Ocurrió un error', 'error', 5000);
}

export function sonido(tipo = 'ok') {
  try {
    const ctx = sonido.ctx || (sonido.ctx = new AudioContext());
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = tipo === 'ok' ? 1400 : 220;
    g.gain.value = 0.06;
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + (tipo === 'ok' ? 0.06 : 0.25));
  } catch { /* sin audio */ }
}

// ---------------- Modales ----------------
const pilaModales = [];
/**
 * Abre un modal. cuerpo: string/crudo HTML. acciones: [{texto, clase, valor, accion(cerrar, raiz)}]
 * Devuelve una promesa con el valor con que se cierra (null al cancelar).
 */
export function modal({ titulo, cuerpo = '', acciones = [], ancho = 520, alAbrir, cerrable = true, clase = '' }) {
  return new Promise((resolve) => {
    const fondo = document.createElement('div');
    fondo.className = 'modal-fondo';
    fondo.innerHTML = `<div class="modal ${esc(clase)}" role="dialog" aria-modal="true" style="max-width:${Number(ancho)}px">
      <header><h2>${esc(titulo)}</h2>${cerrable ? '<button class="x" type="button" aria-label="Cerrar">✕</button>' : ''}</header>
      <div class="modal-cuerpo">${cuerpo}</div>
      ${acciones.length ? '<footer></footer>' : ''}</div>`;
    const raiz = fondo.firstElementChild;
    let cerrado = false;
    const cerrar = (valor = null) => {
      if (cerrado) return;
      cerrado = true;
      fondo.classList.add('fuera');
      pilaModales.splice(pilaModales.indexOf(cerrar), 1);
      setTimeout(() => fondo.remove(), 150);
      resolve(valor);
    };
    const pie = $('footer', raiz);
    for (const a of acciones) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn ${a.clase || ''}`;
      b.textContent = a.texto;
      if (a.atajo) b.dataset.atajo = a.atajo;
      b.addEventListener('click', async () => {
        if (!a.accion) return cerrar(a.valor ?? null);
        b.disabled = true;
        try { await a.accion(cerrar, raiz); } catch (e) { error(e); } finally { b.disabled = false; }
      });
      pie.append(b);
    }
    if (cerrable) {
      $('.x', raiz).addEventListener('click', () => cerrar(null));
      fondo.addEventListener('mousedown', (e) => { if (e.target === fondo) cerrar(null); });
    }
    cerrar.raiz = raiz;
    cerrar.cerrable = cerrable;
    pilaModales.push(cerrar);
    document.body.append(fondo);
    const primero = $('[autofocus]', raiz) || $('input:not([type=hidden]):not([disabled]), select, textarea', raiz);
    setTimeout(() => primero?.focus(), 30);
    alAbrir?.(raiz, cerrar);
  });
}
export const hayModal = () => pilaModales.length > 0;
document.addEventListener('keydown', (e) => {
  const top = pilaModales.at(-1);
  if (!top) return;
  if (e.key === 'Escape' && top.cerrable) { e.preventDefault(); top(null); }
});

export async function confirmar(msg, { titulo = 'Confirmar', textoOk = 'Sí, continuar', peligro = false } = {}) {
  return (await modal({
    titulo, cuerpo: `<p>${esc(msg)}</p>`, ancho: 420,
    acciones: [{ texto: 'Cancelar', clase: 'ghost', valor: false }, { texto: textoOk, clase: peligro ? 'danger' : 'primary', valor: true }],
  })) === true;
}

/**
 * Formulario genérico en un modal.
 * campos: [{nombre, etiqueta, tipo: text|number|select|textarea|checkbox|date|password|color|tel|email,
 *           valor, opciones:[{valor, texto}], requerido, ayuda, paso, min, max, ancho: 'completo', placeholder}]
 * enviar(datos) opcional: async, si lanza error el modal sigue abierto.
 */
export function formulario({ titulo, campos, textoOk = 'Guardar', ancho = 560, enviar, extra = '' }) {
  const cuerpo = `<form class="form-grid" novalidate>${campos.map(campoHtml).join('')}</form>${extra}`;
  return modal({
    titulo, cuerpo, ancho,
    acciones: [
      { texto: 'Cancelar', clase: 'ghost' },
      {
        texto: textoOk, clase: 'primary', accion: async (cerrar, raiz) => {
          const form = $('form', raiz);
          const datos = leerFormulario(form, campos);
          if (!datos) return;
          if (enviar) {
            const r = await enviar(datos);
            cerrar(r ?? datos);
          } else cerrar(datos);
        },
      },
    ],
    alAbrir: (raiz) => {
      $('form', raiz).addEventListener('submit', (e) => { e.preventDefault(); $$('footer .btn.primary', raiz)[0]?.click(); });
      $$('input:not([type=checkbox])', raiz).forEach((i) => i.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); $$('footer .btn.primary', raiz)[0]?.click(); }
      }));
    },
  });
}
function campoHtml(c) {
  const id = `f_${c.nombre}`;
  const v = c.valor ?? '';
  const comunes = `id="${id}" name="${esc(c.nombre)}" ${c.requerido ? 'required' : ''} ${c.placeholder ? `placeholder="${esc(c.placeholder)}"` : ''} ${c.autofocus ? 'autofocus' : ''}`;
  let control;
  if (c.tipo === 'select') {
    control = `<select ${comunes}>${(c.opciones || []).map((o) => `<option value="${esc(o.valor)}" ${String(o.valor) === String(v) ? 'selected' : ''}>${esc(o.texto)}</option>`).join('')}</select>`;
  } else if (c.tipo === 'textarea') {
    control = `<textarea ${comunes} rows="3">${esc(v)}</textarea>`;
  } else if (c.tipo === 'checkbox') {
    return `<label class="check ${c.ancho === 'completo' ? 'completo' : ''}"><input type="checkbox" ${comunes} ${v ? 'checked' : ''}><span>${esc(c.etiqueta)}</span>${c.ayuda ? `<small>${esc(c.ayuda)}</small>` : ''}</label>`;
  } else {
    const tipo = c.tipo || 'text';
    control = `<input type="${tipo === 'number' ? 'text' : esc(tipo)}" ${tipo === 'number' ? `inputmode="decimal" data-numero="1"` : ''} value="${esc(v)}" ${comunes} autocomplete="off">`;
  }
  return `<label class="field ${c.ancho === 'completo' ? 'completo' : ''}"><span>${esc(c.etiqueta)}${c.requerido ? ' *' : ''}</span>${control}${c.ayuda ? `<small>${esc(c.ayuda)}</small>` : ''}</label>`;
}
function leerFormulario(form, campos) {
  const datos = {};
  for (const c of campos) {
    const el = form.elements[c.nombre];
    if (!el) continue;
    el.classList.remove('invalido');
    let v;
    if (c.tipo === 'checkbox') v = el.checked;
    else if (c.tipo === 'number') {
      const s = el.value.trim().replace(/,/gu, '');
      v = s === '' ? null : Number(s);
      if (s !== '' && !Number.isFinite(v)) { el.classList.add('invalido'); el.focus(); toast(`${c.etiqueta}: número inválido`, 'error'); return null; }
    } else v = c.tipo === 'password' ? el.value : el.value.trim();
    if (c.requerido && (v === '' || v === null)) { el.classList.add('invalido'); el.focus(); toast(`Falta ${c.etiqueta}`, 'error'); return null; }
    datos[c.nombre] = v;
  }
  return datos;
}

/** Pide autorización de gerente (usuario + PIN). Devuelve {usuario, pin} o null. */
export function autorizar(motivo, permiso) {
  return modal({
    titulo: '🔐 Autorización de gerente', ancho: 400,
    cuerpo: `<p class="muted">${esc(motivo)}</p><form class="form-grid una"><label class="field"><span>Usuario del gerente</span>
      <input name="usuario" autocomplete="off" autocapitalize="none" required></label>
      <label class="field"><span>PIN o contraseña</span><input name="pin" type="password" inputmode="numeric" autocomplete="off" required></label></form>`,
    acciones: [
      { texto: 'Cancelar', clase: 'ghost' },
      {
        texto: 'Autorizar', clase: 'primary', accion: async (cerrar, raiz) => {
          const f = $('form', raiz);
          const usuario = f.usuario.value.trim().toLowerCase();
          const secreto = f.pin.value;
          if (!usuario || !secreto) return toast('Escribe usuario y PIN', 'error');
          const cred = /^\d{4,8}$/u.test(secreto) ? { usuario, pin: secreto } : { usuario, password: secreto };
          const r = await api('/auth/autorizar', { method: 'POST', body: { ...cred, permiso } });
          toast(`Autorizó ${r.nombre}`);
          cerrar(cred);
        },
      },
    ],
    alAbrir: (raiz) => $('form', raiz).addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); $('footer .btn.primary', raiz).click(); }
    }),
  });
}

/** Ejecuta fn(autorizacion); si el servidor pide autorización, la solicita y reintenta. */
export async function conAutorizacion(fn, motivo, permiso) {
  try {
    return await fn(null);
  } catch (e) {
    if (e instanceof ErrorApi && e.status === 403 && e.data.requiere_autorizacion) {
      const auth = await autorizar(e.message || motivo, permiso);
      if (!auth) return null;
      return fn(auth);
    }
    throw e;
  }
}

// ---------------- Impresión ----------------
export function imprimirHtml(cuerpo, { ancho = 80, titulo = 'Impresión' } = {}) {
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.append(iframe);
  const doc = iframe.contentDocument;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(titulo)}</title>
    <link rel="stylesheet" href="/css/ticket.css?v=__VERSION__"><style>@page{size:${ancho === 'carta' ? 'letter' : `${ancho}mm auto`};margin:${ancho === 'carta' ? '12mm' : '2mm'}}</style>
    </head><body class="${ancho === 'carta' ? 'carta' : `t${ancho}`}">${cuerpo}</body></html>`);
  doc.close();
  const lanzar = () => {
    iframe.contentWindow.focus();
    iframe.contentWindow.print();
    // Regresa el foco a la caja (el iframe de impresión no debe quedarse con el teclado).
    window.focus();
    const destino = [...document.querySelectorAll('.modal-fondo')].at(-1)?.querySelector('footer .btn.primary') || document.getElementById('escaner');
    destino?.focus();
    setTimeout(() => iframe.remove(), 60_000);
  };
  const css = doc.querySelector('link');
  if (css.sheet) setTimeout(lanzar, 50); else css.addEventListener('load', () => setTimeout(lanzar, 50));
  setTimeout(() => { if (document.body.contains(iframe) && !iframe.dataset.ok) { iframe.dataset.ok = 1; } }, 3000);
}

// ---------------- Código de barras EAN-13 / EAN-8 (SVG) ----------------
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const PARIDAD = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
export function digitoEan(base) {
  let s = 0;
  const n = base.length;
  for (let i = 0; i < n; i++) s += Number(base[n - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return String((10 - (s % 10)) % 10);
}
export function eanValido(c) {
  return /^(\d{8}|\d{13})$/u.test(c) && digitoEan(c.slice(0, -1)) === c.at(-1);
}
export function codigoBarrasSvg(codigo, { alto = 50, modulo = 2 } = {}) {
  let bits = '';
  if (/^\d{13}$/u.test(codigo) && eanValido(codigo)) {
    const p = PARIDAD[Number(codigo[0])];
    bits = '101';
    for (let i = 1; i <= 6; i++) bits += (p[i - 1] === 'L' ? L : G)[Number(codigo[i])];
    bits += '01010';
    for (let i = 7; i <= 12; i++) bits += R[Number(codigo[i])];
    bits += '101';
  } else if (/^\d{8}$/u.test(codigo) && eanValido(codigo)) {
    bits = '101';
    for (let i = 0; i < 4; i++) bits += L[Number(codigo[i])];
    bits += '01010';
    for (let i = 4; i < 8; i++) bits += R[Number(codigo[i])];
    bits += '101';
  } else {
    return `<div class="sin-barras">${esc(codigo)}</div>`;
  }
  const ancho = (bits.length + 18) * modulo;
  let rects = '';
  for (let i = 0; i < bits.length; i++) if (bits[i] === '1') rects += `<rect x="${(i + 9) * modulo}" y="0" width="${modulo}" height="${alto}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ancho} ${alto + 14}" class="barras"><rect width="100%" height="100%" fill="#fff"/>
    <g fill="#000">${rects}</g><text x="${ancho / 2}" y="${alto + 12}" font-family="monospace" font-size="12" text-anchor="middle">${esc(codigo)}</text></svg>`;
}

// ---------------- Enrutador ----------------
const rutas = new Map();
/** registrarRuta('productos', {titulo, icono, permiso, grupo, render: async (contenedor, params) => {}}) */
export function registrarRuta(nombre, def) {
  rutas.set(nombre, { nombre, ...def });
}
export const listaRutas = () => [...rutas.values()];
export function ir(ruta) {
  if (location.hash !== `#/${ruta}`) location.hash = `#/${ruta}`;
  else window.dispatchEvent(new HashChangeEvent('hashchange'));
}
export function rutaActual() {
  const [nombre, ...resto] = location.hash.replace(/^#\/?/u, '').split('/');
  return { nombre: nombre || 'venta', params: resto };
}
export function obtenerRuta(nombre) {
  return rutas.get(nombre);
}

/** Pequeño helper para cabeceras de página. */
export function encabezado(titulo, acciones = '') {
  return `<div class="pagina-cab"><h1>${esc(titulo)}</h1><div class="acciones">${acciones}</div></div>`;
}

/** Pinta una tabla. columnas: [{titulo, campo | valor(fila) -> html string, clase}] */
export function tabla(columnas, filas, { vacio = 'Sin registros', clic } = {}) {
  if (!filas.length) return `<div class="vacio">${esc(vacio)}</div>`;
  return `<div class="tabla-cont"><table class="tabla"><thead><tr>${columnas.map((c) => `<th class="${c.clase || ''}">${esc(c.titulo)}</th>`).join('')}</tr></thead>
    <tbody>${filas.map((f, i) => `<tr ${clic ? `data-fila="${i}" class="clic"` : ''}>${columnas.map((c) => `<td class="${c.clase || ''}">${c.valor ? c.valor(f) : esc(f[c.campo])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
