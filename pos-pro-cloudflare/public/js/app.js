// Arranque: sesión, configuración inicial, menú y enrutador.
import {
  estado, api, $, $$, esc, toast, error, modal, formulario, listaRutas, obtenerRuta, rutaActual, ir, hayModal, ErrorApi,
} from './core.js';
import './venta.js';
import './caja.js';
import './ventas.js';
import './productos.js';
import './inventario.js';
import './clientes.js';
import './promociones.js';
import './reportes.js';
import './admin.js';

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
      <label class="check completo"><input type="checkbox" name="demo" checked> Cargar catálogo de ejemplo (64 productos de abarrotes, clientes y promociones)</label>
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
      const r = await api('/auth/login', { method: 'POST', body: { usuario: f.usuario.value, password: f.password.value } });
      recordarUsuario(r.usuario);
      arrancar();
    } catch (err) { error(err); f.password.select(); }
  });
  setTimeout(() => (recientes.length ? null : $('#f-login input')?.focus()), 50);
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
      const enviar = async () => {
        try {
          const r = await api('/auth/pin', { method: 'POST', body: { usuario: u.usuario, pin } });
          recordarUsuario(r.usuario);
          cerrar(true);
          arrancar();
        } catch (e) { error(e); pin = ''; pintar(raizM); }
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
      <nav class="nav">${Object.entries(grupos).map(([g, rs]) => `<div class="grupo">${esc(g)}</div>${rs.map((r) =>
        `<a href="#/${r.nombre}" data-ruta="${r.nombre}" title="${esc(r.titulo)}"><span class="ico">${r.icono}</span><span>${esc(r.titulo)}</span></a>`).join('')}`).join('')}</nav>
      <div class="usuario-box"><span class="avatar">${esc(iniciales(u.nombre))}</span><div><b>${esc(u.nombre)}</b>${esc(u.rol)} ·
        <button id="salir" type="button">Salir</button> · <button id="mi-clave" type="button">Mi contraseña</button> · <button id="compactar" type="button">Menú</button></div></div>
    </aside>
    <main class="principal"><div id="offline" class="barra-offline ${navigator.onLine ? 'oculto' : ''}">Sin internet: las ventas se guardan y se envían solas al volver la conexión</div><div id="vista"></div></main>
  </div>`;
  $('#salir').addEventListener('click', salir);
  $('#mi-clave').addEventListener('click', () => formulario({
    titulo: '🔑 Cambiar mi contraseña', textoOk: 'Cambiar', ancho: 420,
    campos: [
      { nombre: 'actual', etiqueta: 'Contraseña actual', tipo: 'password', requerido: true, autofocus: true, ancho: 'completo' },
      { nombre: 'nueva', etiqueta: 'Nueva contraseña (mín. 8)', tipo: 'password', requerido: true, ancho: 'completo' },
    ],
    enviar: async (d) => { await api('/auth/cambiar-password', { method: 'POST', body: d }); toast('Contraseña actualizada'); },
  }).catch(error));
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
    ruta = obtenerRuta('venta');
    if (location.hash !== '#/venta') history.replaceState(null, '', '#/venta');
  }
  $$('.nav a').forEach((a) => a.classList.toggle('activo', a.dataset.ruta === ruta.nombre));
  const vista = $('#vista');
  if (!vista) return;
  try { salidaActual?.salir?.(); } catch { /* nada */ }
  salidaActual = null;
  vista.className = ruta.pantallaCompleta ? 'pantalla-completa' : 'contenido';
  vista.innerHTML = '<div class="muted" style="padding:30px">Cargando…</div>';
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
  const mapa = { v: 'venta', c: 'caja', h: 'ventas', p: 'productos', i: 'inventario', l: 'clientes', r: 'reportes' };
  const destino = mapa[e.key.toLowerCase()];
  if (destino && obtenerRuta(destino)) { e.preventDefault(); ir(destino); }
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
arrancar();
