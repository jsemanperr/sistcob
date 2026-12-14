// Arranque: sesión, configuración inicial, menú y enrutador.
import {
  estado, api, $, $$, esc, toast, error, modal, formulario, listaRutas, obtenerRuta, rutaActual, ir, hayModal, ErrorApi,
} from './core.js';
import './inicio.js';
import './venta.js';
import './caja.js';
import './ventas.js';
import './productos.js';
import './inventario.js';
import './clientes.js';
import './promociones.js';
import './reportes.js';
import './admin.js';
import './telegram.js';
import './datos-prueba.js';
import './gastos.js';
import './etiquetas.js';
import './verificador.js';
import { vincularTelegram } from './telegram.js';
import { iniciarHerramientas } from './paleta.js';
import './animar.js';

const raiz = document.getElementById('raiz');
const RECIENTES = 'pos_usuarios_recientes';

function recordarUsuario(u) {
  const lista = JSON.parse(localStorage.getItem(RECIENTES) || '[]').filter((x) => x.usuario !== u.usuario);
  lista.unshift({ usuario: u.usuario, nombre: u.nombre, tiene_pin: u.tiene_pin });
  localStorage.setItem(RECIENTES, JSON.stringify(lista.slice(0, 8)));
}
const iniciales = (n) => String(n || '?').split(/\s+/u).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

async function arrancar() {
  try {
    const yo = await api('/auth/yo');
    entrar(yo);
  } catch (e) {
    if (e instanceof ErrorApi && e.status === 401) {
      const s = await api('/setup').catch(() => ({ necesita_setup: false }));
      if (s.necesita_setup) return pantallaSetup(s.requiere_codigo);
      return pantallaLogin(s.tienda);
    }
    raiz.innerHTML = `<div class="login"><div class="caja-login"><div class="logo">🛒</div><h1>Sin conexión</h1>
      <p class="muted">${esc(e.message)}</p><button class="btn primary" id="reintentar">Reintentar</button></div></div>`;
    $('#reintentar').onclick = arrancar;
  }
}

function pantallaSetup(requiereCodigo) {
  raiz.innerHTML = `<div class="login"><div class="caja-login ancha">
    <div class="logo">🛒</div><h1>Bienvenido a tu nuevo punto de venta</h1>
    <p class="muted">Configura tu tienda y crea la cuenta de administrador. Solo se hace una vez.</p>
    <form id="f-setup" class="form-grid" autocomplete="off">
      ${requiereCodigo ? '<label class="field completo"><span>Código de instalación</span><input name="codigo" required autocomplete="off" placeholder="El código que te dieron al instalar"></label>' : ''}
      <label class="field completo"><span>Nombre de la tienda</span><input name="tienda" required placeholder="Ej. Súper Central"></label>
      <label class="field"><span>Tu nombre</span><input name="nombre" required placeholder="Ej. José Manuel"></label>
      <label class="field"><span>Usuario</span><input name="usuario" required autocapitalize="none" placeholder="ej. jose"></label>
      <label class="field"><span>Contraseña (mín. 8)</span><input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
      <label class="field"><span>PIN rápido (4-8 dígitos)</span><input name="pin" inputmode="numeric" pattern="\\d{4,8}" placeholder="Opcional"></label>
      <label class="check completo"><input type="checkbox" name="demo" checked><span>Cargar catálogo de ejemplo (64 productos de abarrotes, clientes y promociones). Lo puedes borrar después.</span></label>
      <button class="btn primary lg completo" style="grid-column:1/-1">Crear mi tienda</button>
    </form></div></div>`;
  $('#f-setup').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const b = f.querySelector('button');
    b.disabled = true;
    try {
      const r = await api('/setup', { method: 'POST', body: {
        codigo: f.codigo?.value, tienda: f.tienda.value, nombre: f.nombre.value, usuario: f.usuario.value, password: f.password.value,
        pin: f.pin.value || undefined, demo: f.demo.checked,
      } });
      recordarUsuario(r.usuario);
      toast('¡Listo! Tu tienda está configurada');
      arrancar();
    } catch (err) { error(err); b.disabled = false; }
  });
}

function pantallaLogin(tienda) {
  const recientes = JSON.parse(localStorage.getItem(RECIENTES) || '[]').filter((u) => u.tiene_pin);
  raiz.innerHTML = `<div class="login"><div class="caja-login">
    <div class="logo">🛒</div><h1>${esc(tienda || 'Punto de venta')}</h1><p class="muted">Inicia sesión para abrir la caja</p>
    ${recientes.length ? `<div class="usuarios-rapidos">${recientes.map((u, i) => `<button type="button" data-i="${i}">
      <div class="avatar">${esc(iniciales(u.nombre))}</div>${esc(u.nombre.split(' ')[0])}</button>`).join('')}</div>
      <p class="muted centro" style="margin:14px 0 0;font-size:13px">o entra con usuario y contraseña</p>` : ''}
    <form id="f-login" autocomplete="on">
      <label class="field"><span>Usuario</span><input name="usuario" required autocapitalize="none" autocomplete="username"></label>
      <label class="field"><span>Contraseña</span><input name="password" type="password" required autocomplete="current-password"></label>
      <button class="btn primary lg">Entrar</button>
    </form></div></div>`;
  $$('.usuarios-rapidos button').forEach((b) => b.addEventListener('click', () => loginPin(recientes[Number(b.dataset.i)])));
  $('#f-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const r = await conCodigo2fa((codigo) => api('/auth/login', { method: 'POST', body: { usuario: f.usuario.value, password: f.password.value, codigo } }));
      if (!r) return;
      recordarUsuario(r.usuario);
      arrancar();
    } catch (err) { error(err); f.password.select(); }
  });
  setTimeout(() => (recientes.length ? null : $('#f-login input')?.focus()), 50);
}

/** Si el servidor pide verificación en dos pasos, solicita el código y reintenta. */
async function conCodigo2fa(fn) {
  try {
    return await fn(undefined);
  } catch (e) {
    if (!(e instanceof ErrorApi) || !e.data.requiere_2fa) throw e;
    for (let intento = 0; intento < 3; intento++) {
      const d = await formulario({
        titulo: '🔐 Verificación en dos pasos', textoOk: 'Verificar', ancho: 380,
        campos: [{ nombre: 'codigo', etiqueta: 'Código de 6 dígitos de tu app de autenticación', tipo: 'text', requerido: true, autofocus: true, ancho: 'completo', placeholder: '123456' }],
      });
      if (!d) return null;
      try { return await fn(d.codigo.replace(/\D/gu, '')); } catch (e2) {
        if (!(e2 instanceof ErrorApi) || !e2.data.requiere_2fa) throw e2;
        toast(e2.message, 'error');
      }
    }
    return null;
  }
}

/** Escala toda la interfaz (útil en pantallas táctiles grandes o para quien ve poco). */
function aplicarZoom(z) {
  const v = ['90', '100', '115', '130'].includes(String(z)) ? String(z) : '100';
  localStorage.setItem('pos_zoom', v);
  document.documentElement.style.zoom = v === '100' ? '' : String(Number(v) / 100);
  document.documentElement.style.setProperty('--zoom', String(Number(v) / 100));
  document.documentElement.dataset.zoom = v;
}
aplicarZoom(localStorage.getItem('pos_zoom') || '100');

/** Tema claro, oscuro o automático (sigue al sistema). */
const mqOscuro = window.matchMedia?.('(prefers-color-scheme: dark)');
function aplicarTema(t) {
  const v = ['claro', 'oscuro', 'auto'].includes(t) ? t : 'claro';
  localStorage.setItem('pos_tema', v);
  const oscuro = v === 'oscuro' || (v === 'auto' && mqOscuro?.matches);
  document.documentElement.dataset.tema = oscuro ? 'oscuro' : 'claro';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', oscuro ? '#070c17' : '#0b1220');
}
aplicarTema(localStorage.getItem('pos_tema') || 'claro');
mqOscuro?.addEventListener?.('change', () => { if (localStorage.getItem('pos_tema') === 'auto') aplicarTema('auto'); });
window.addEventListener('pos:tema', (e) => aplicarTema(e.detail));

async function miCuenta() {
  const yo = await api('/auth/yo');
  const op = await modal({
    titulo: '👤 Mi cuenta', ancho: 460,
    cuerpo: `<p><b>${esc(yo.usuario.nombre)}</b> · ${esc(yo.usuario.usuario)} · ${esc(yo.usuario.rol)}</p>
      <p>Verificación en dos pasos: ${yo.usuario.tiene_2fa ? '<span class="badge verde">🔐 Activa</span>' : '<span class="badge ambar">Desactivada</span>'}</p>
      <div class="menu-botones">
        <button type="button" class="btn lg" data-v="clave">🔑 Cambiar mi contraseña</button>
        <button type="button" class="btn lg" data-v="2fa">${yo.usuario.tiene_2fa ? '🔓 Desactivar verificación en dos pasos' : '🔐 Activar verificación en dos pasos'}</button>
        <button type="button" class="btn lg" data-v="telegram">📲 Vincular mi Telegram (alertas y consultas)</button>
        <button type="button" class="btn lg" data-v="cerrar">🚪 Cerrar sesión en todos los demás equipos</button>
      </div>
      <p style="margin-top:14px"><b>Tamaño de pantalla</b> <span class="muted">(en este equipo)</span></p>
      <div class="acciones-fila" id="zoom-opciones">${[['90', 'Compacto'], ['100', 'Normal'], ['115', 'Grande'], ['130', 'Extra grande']].map(([z, t]) =>
        `<button type="button" class="chip ${(localStorage.getItem('pos_zoom') || '100') === z ? 'activo' : ''}" data-zoom="${z}">${t}</button>`).join('')}
      </div>
      <p style="margin-top:14px"><b>Tema</b> <span class="muted">(en este equipo)</span></p>
      <div class="acciones-fila" id="tema-opciones">${[['claro', '☀️ Claro'], ['oscuro', '🌙 Oscuro'], ['auto', '🖥 Automático']].map(([z, t]) =>
        `<button type="button" class="chip ${(localStorage.getItem('pos_tema') || 'claro') === z ? 'activo' : ''}" data-tema="${z}">${t}</button>`).join('')}
      </div>`,
    alAbrir: (raiz, cerrar) => {
      $$('[data-v]', raiz).forEach((b) => b.addEventListener('click', () => cerrar(b.dataset.v)));
      $$('[data-zoom]', raiz).forEach((b) => b.addEventListener('click', () => {
        aplicarZoom(b.dataset.zoom);
        $$('[data-zoom]', raiz).forEach((x) => x.classList.toggle('activo', x === b));
      }));
      $$('[data-tema]', raiz).forEach((b) => b.addEventListener('click', () => {
        aplicarTema(b.dataset.tema);
        $$('[data-tema]', raiz).forEach((x) => x.classList.toggle('activo', x === b));
      }));
    },
  });
  if (op === 'clave') {
    await formulario({
      titulo: '🔑 Cambiar mi contraseña', textoOk: 'Cambiar', ancho: 420,
      campos: [
        { nombre: 'actual', etiqueta: 'Contraseña actual', tipo: 'password', requerido: true, autofocus: true, ancho: 'completo' },
        { nombre: 'nueva', etiqueta: 'Nueva contraseña (mín. 8)', tipo: 'password', requerido: true, ancho: 'completo' },
      ],
      enviar: async (d) => { await api('/auth/cambiar-password', { method: 'POST', body: d }); toast('Contraseña actualizada; se cerró la sesión en otros equipos'); },
    });
  } else if (op === '2fa' && !yo.usuario.tiene_2fa) {
    const ini = await formulario({
      titulo: '🔐 Activar verificación en dos pasos', textoOk: 'Continuar', ancho: 420,
      campos: [{ nombre: 'password', etiqueta: 'Confirma tu contraseña', tipo: 'password', requerido: true, autofocus: true, ancho: 'completo' }],
      enviar: (d) => api('/auth/2fa/iniciar', { method: 'POST', body: d }),
    });
    if (!ini?.secreto) return;
    const grupos = ini.secreto.match(/.{1,4}/gu).join(' ');
    await formulario({
      titulo: '🔐 Agrega la clave a tu app', textoOk: 'Activar', ancho: 500,
      campos: [{ nombre: 'codigo', etiqueta: 'Código de 6 dígitos que muestra la app', requerido: true, ancho: 'completo', placeholder: '123456' }],
      extra: `<div class="aviso-2fa">
        <p>1. Abre <b>Google Authenticator</b>, <b>Microsoft Authenticator</b> o <b>Authy</b> en tu celular.</p>
        <p>2. Elige «Agregar cuenta» → «Ingresar clave de configuración» y escribe:</p>
        <p class="clave-2fa"><code>${esc(grupos)}</code></p>
        <p class="muted">Cuenta: ${esc(yo.usuario.usuario)} · Tipo: basada en tiempo. Si abres esto en el celular: <a href="${esc(ini.uri)}">abrir en la app</a>.</p>
        <p>3. Escribe arriba el código de 6 dígitos que te muestra para confirmar.</p></div>`,
      enviar: async (d) => { await api('/auth/2fa/activar', { method: 'POST', body: { codigo: d.codigo.replace(/\D/gu, '') } }); toast('Verificación en dos pasos activada 🔐'); },
    });
  } else if (op === '2fa') {
    await formulario({
      titulo: '🔓 Desactivar verificación en dos pasos', textoOk: 'Desactivar', ancho: 420,
      campos: [
        { nombre: 'password', etiqueta: 'Tu contraseña', tipo: 'password', requerido: true, autofocus: true, ancho: 'completo' },
        { nombre: 'codigo', etiqueta: 'Código actual de tu app', requerido: true, ancho: 'completo' },
      ],
      enviar: async (d) => { await api('/auth/2fa/desactivar', { method: 'POST', body: d }); toast('Verificación en dos pasos desactivada', 'aviso'); },
    });
  } else if (op === 'telegram') {
    await vincularTelegram();
  } else if (op === 'cerrar') {
    await api('/auth/cerrar-todas', { method: 'POST' });
    toast('Listo: se cerró tu sesión en todos los demás equipos');
  }
}

function loginPin(u) {
  let pin = '';
  const pintar = (raizM) => { $('.pin-puntos', raizM).innerHTML = Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<i class="${i < pin.length ? 'lleno' : ''}"></i>`).join(''); };
  modal({
    titulo: `Hola, ${u.nombre.split(' ')[0]}`, ancho: 340,
    cuerpo: `<p class="muted centro">Escribe tu PIN</p><div class="pin-puntos"></div>
      <div class="teclado-pin">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '⌫', 0, '✓'].map((k) => `<button type="button" data-k="${k}">${k}</button>`).join('')}</div>`,
    alAbrir: (raizM, cerrar) => {
      pintar(raizM);
      let enviando = false;
      const enviar = async () => {
        if (enviando) return;
        enviando = true;
        try {
          const r = await conCodigo2fa((codigo) => api('/auth/pin', { method: 'POST', body: { usuario: u.usuario, pin, codigo } }));
          if (!r) { pin = ''; pintar(raizM); return; }
          recordarUsuario(r.usuario);
          cerrar(true);
          arrancar();
        } catch (e) { error(e); pin = ''; pintar(raizM); } finally { enviando = false; }
      };
      const tecla = (k) => {
        if (k === '⌫') pin = pin.slice(0, -1);
        else if (k === '✓') return enviar();
        else if (pin.length < 8) pin += k;
        pintar(raizM);
      };
      $$('.teclado-pin button', raizM).forEach((b) => b.addEventListener('click', () => tecla(b.dataset.k)));
      const tec = (e) => {
        if (!document.body.contains(raizM)) return document.removeEventListener('keydown', tec);
        if (enviando || e.target.closest?.('input, textarea, select')) return; // p. ej. el código de 2 pasos
        if (/^\d$/u.test(e.key)) tecla(e.key);
        else if (e.key === 'Backspace') tecla('⌫');
        else if (e.key === 'Enter') tecla('✓');
      };
      document.addEventListener('keydown', tec);
    },
  });
}

function entrar(yo) {
  estado.usuario = yo.usuario;
  estado.permisos = yo.permisos;
  estado.tienda = yo.tienda;
  const cajas = String(yo.tienda.cajas || 'Caja 1').split(',').map((s) => s.trim()).filter(Boolean);
  if (!estado.caja || !cajas.includes(estado.caja)) estado.caja = cajas[0];
  localStorage.setItem('pos_caja', estado.caja);
  document.title = `${yo.tienda.tienda_nombre} · Punto de venta`;
  pintarLayout();
  navegar();
}

function pintarLayout() {
  const u = estado.usuario;
  const grupos = {};
  for (const r of listaRutas()) {
    if (r.oculta || (r.permiso && !estado.permisos.includes(r.permiso))) continue;
    (grupos[r.grupo || 'Operación'] ||= []).push(r);
  }
  raiz.innerHTML = `<div id="app" class="${localStorage.getItem('pos_menu_compacto') === '1' ? 'compacto' : ''}">
    <aside class="lateral">
      <div class="marca"><span class="logo">🛒</span><div>${esc(estado.tienda.tienda_nombre)}<small>${esc(estado.caja)}</small></div></div>
      <div class="herramientas">
        <button type="button" class="buscador" data-herr="buscar" title="Buscar (Ctrl+K)"><span>🔍</span><span class="txt">Buscar…</span><kbd>Ctrl K</kbd></button>
        <button type="button" class="campana" data-herr="avisos" title="Avisos"><span>🔔</span><b class="contador oculto">0</b></button>
      </div>
      <nav class="nav">${Object.entries(grupos).map(([g, rs]) => `<div class="grupo">${esc(g)}</div>${rs.map((r) =>
        `<a href="#/${r.nombre}" data-ruta="${r.nombre}" title="${esc(r.titulo)}"><span class="ico">${r.icono}</span><span>${esc(r.titulo)}</span></a>`).join('')}`).join('')}</nav>
      <div class="usuario-box"><span class="avatar">${esc(iniciales(u.nombre))}</span><div><b>${esc(u.nombre)}</b>${esc(u.rol)} ·
        <button id="salir" type="button">Salir</button> · <button id="mi-clave" type="button">Mi cuenta</button> · <button id="compactar" type="button">Menú</button></div></div>
    </aside>
    <main class="principal"><div id="offline" class="barra-offline ${navigator.onLine ? 'oculto' : ''}">Sin internet: las ventas se guardan y se envían solas al volver la conexión</div><div id="vista"></div></main>
  </div>`;
  $('#salir').addEventListener('click', salir);
  iniciarHerramientas();
  $('#mi-clave').addEventListener('click', () => miCuenta().catch(error));
  $('#compactar').addEventListener('click', () => {
    const c = $('#app').classList.toggle('compacto');
    localStorage.setItem('pos_menu_compacto', c ? '1' : '0');
  });
}

async function salir() {
  await api('/auth/logout', { method: 'POST' }).catch(() => {});
  estado.usuario = null;
  location.hash = '';
  arrancar();
}

let salidaActual = null;
async function navegar() {
  if (!estado.usuario) return;
  const { nombre, params } = rutaActual();
  let ruta = obtenerRuta(nombre);
  if (!ruta || (ruta.permiso && !estado.permisos.includes(ruta.permiso))) {
    // Dueños y gerentes empiezan en el panel de Inicio; cajeros directo a vender.
    const inicio = !location.hash.replace(/^#\/?/u, '') && estado.permisos.includes('reportes') ? 'inicio' : 'venta';
    ruta = obtenerRuta(inicio);
    if (location.hash !== `#/${inicio}`) history.replaceState(null, '', `#/${inicio}`);
  }
  $$('.nav a').forEach((a) => a.classList.toggle('activo', a.dataset.ruta === ruta.nombre));
  const vista = $('#vista');
  if (!vista) return;
  try { salidaActual?.salir?.(); } catch { /* nada */ }
  salidaActual = null;
  vista.className = ruta.pantallaCompleta ? 'pantalla-completa' : 'contenido';
  vista.innerHTML = '<div class="esqueleto-pagina"><div class="esqueleto titulo"></div><div class="esqueleto-fila"><div class="esqueleto"></div><div class="esqueleto"></div><div class="esqueleto"></div></div><div class="esqueleto alto"></div></div>';
  try {
    salidaActual = await ruta.render(vista, params);
  } catch (e) {
    error(e);
    vista.innerHTML = `<div class="vacio">No se pudo cargar: ${esc(e.message)}</div>`;
  }
}

window.addEventListener('hashchange', navegar);
window.addEventListener('pos:sesion-terminada', () => {
  if (!estado.usuario) return;
  estado.usuario = null;
  toast('Tu sesión terminó, vuelve a entrar', 'aviso');
  arrancar();
});
window.addEventListener('online', () => { estado.enLinea = true; $('#offline')?.classList.add('oculto'); window.dispatchEvent(new Event('pos:en-linea')); });
window.addEventListener('offline', () => { estado.enLinea = false; $('#offline')?.classList.remove('oculto'); });

// Atajos globales de navegación (Alt + letra)
document.addEventListener('keydown', (e) => {
  if (!estado.usuario || hayModal() || !e.altKey) return;
  const mapa = { v: 'venta', c: 'caja', h: 'ventas', p: 'productos', i: 'inventario', l: 'clientes', r: 'reportes', n: 'inicio', g: 'gastos', e: 'etiquetas' };
  const destino = mapa[e.key.toLowerCase()];
  if (destino && obtenerRuta(destino)) { e.preventDefault(); ir(destino); }
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
arrancar();
