// Buscador universal (Ctrl+K): páginas, acciones, productos, clientes y tickets. También el centro de avisos.
import {
  api, esc, dinero, estado, listaRutas, ir, $, $$, hayModal, modal, debounce, error,
} from './core.js';

/** Qué hacer cuando tocan un aviso. */
export function accionAviso(a) {
  if (!a) return;
  if (a.ruta) return ir(a.ruta);
  if (a.accion === 'cuenta') return $('#mi-clave')?.click();
  if (a.accion === 'telegram') return import('./telegram.js').then((m) => m.vincularTelegram()).catch(error);
}

function acciones() {
  const p = (x) => estado.permisos.includes(x);
  const lista = [
    { icono: '🛒', texto: 'Nueva venta', ayuda: 'Ir a vender', clave: 'vender cobrar caja', hacer: () => ir('venta') },
    p('gastos') && { icono: '🧾', texto: 'Registrar un gasto', ayuda: 'Renta, luz, sueldos…', clave: 'gasto pagar salida', hacer: async () => (await import('./gastos.js')).nuevoGasto() },
    p('productos') && { icono: '🏷', texto: 'Imprimir etiquetas de precio', ayuda: 'Con código de barras', clave: 'etiquetas precios imprimir codigo barras', hacer: () => ir('etiquetas') },
    p('vender') && { icono: '🔎', texto: 'Verificador de precios', ayuda: 'Pantalla para que el cliente escanee', clave: 'verificador checador precios kiosko', hacer: () => ir('verificador') },
    p('productos') && { icono: '➕', texto: 'Nuevo producto', ayuda: 'Catálogo', clave: 'alta producto agregar', hacer: () => ir('productos') },
    p('inventario') && { icono: '📥', texto: 'Entrada de mercancía', ayuda: 'Inventario y compras', clave: 'compra entrada surtir inventario', hacer: () => ir('inventario') },
    { icono: '🌙', texto: document.documentElement.dataset.tema === 'oscuro' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro', ayuda: 'Solo en este equipo', clave: 'tema oscuro claro noche modo', hacer: () => window.dispatchEvent(new CustomEvent('pos:tema', { detail: document.documentElement.dataset.tema === 'oscuro' ? 'claro' : 'oscuro' })) },
    { icono: '🔔', texto: 'Ver avisos', ayuda: 'Stock, cajas, créditos…', clave: 'avisos notificaciones alertas', hacer: () => abrirAvisos() },
    { icono: '📲', texto: 'Vincular mi Telegram', ayuda: 'Alertas y consultas en el celular', clave: 'telegram bot celular', hacer: () => import('./telegram.js').then((m) => m.vincularTelegram()) },
    { icono: '👤', texto: 'Mi cuenta', ayuda: 'Contraseña, 2FA, tamaño y tema', clave: 'cuenta contraseña perfil 2fa zoom', hacer: () => $('#mi-clave')?.click() },
    { icono: '⛶', texto: 'Pantalla completa', ayuda: 'F11', clave: 'pantalla completa fullscreen', hacer: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()) },
    { icono: '🚪', texto: 'Cerrar sesión', ayuda: '', clave: 'salir logout cerrar sesion', hacer: () => $('#salir')?.click() },
  ];
  return lista.filter(Boolean);
}

const normal = (t) => String(t || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const coincide = (q, ...textos) => { const t = normal(textos.join(' ')); return normal(q).split(/\s+/u).every((p) => t.includes(p)); };

let abierta = false;
export async function abrirPaleta() {
  if (abierta || !estado.usuario) return;
  abierta = true;
  let resultados = [];
  let sel = 0;
  let consulta = 0;
  await modal({
    titulo: 'Buscar', ancho: 640, clase: 'paleta',
    cuerpo: `<div class="paleta-buscar"><span>🔍</span><input id="paleta-q" placeholder="Busca una página, acción, producto, cliente o #ticket…" autocomplete="off" spellcheck="false"></div>
      <div class="paleta-res" id="paleta-res" role="listbox"></div>
      <div class="paleta-pie muted"><span><kbd>↑</kbd><kbd>↓</kbd> moverse</span><span><kbd>Enter</kbd> abrir</span><span><kbd>Esc</kbd> cerrar</span></div>`,
    alAbrir: (raiz, cerrar) => {
      const inp = $('#paleta-q', raiz);
      const cont = $('#paleta-res', raiz);
      const pintar = () => {
        if (!resultados.length) { cont.innerHTML = '<div class="vacio chico">Sin resultados</div>'; return; }
        let grupo = '';
        cont.innerHTML = resultados.map((r, i) => {
          const cab = r.grupo !== grupo ? `<div class="paleta-grupo">${esc((grupo = r.grupo))}</div>` : '';
          return `${cab}<button type="button" class="paleta-item ${i === sel ? 'sel' : ''}" data-i="${i}" role="option">
            <span class="ico">${esc(r.icono)}</span><span class="txt"><b>${esc(r.texto)}</b>${r.ayuda ? `<small>${esc(r.ayuda)}</small>` : ''}</span>
            ${r.extra ? `<span class="extra">${esc(r.extra)}</span>` : ''}</button>`;
        }).join('');
        $('.paleta-item.sel', cont)?.scrollIntoView({ block: 'nearest' });
      };
      const ejecutar = async (r) => {
        if (!r) return;
        cerrar(null);
        try { await r.hacer(); } catch (e) { error(e); }
      };
      const locales = (q) => {
        const paginas = listaRutas().filter((r) => !r.oculta && (!r.permiso || estado.permisos.includes(r.permiso)))
          .filter((r) => !q || coincide(q, r.titulo, r.nombre, r.grupo || ''))
          .map((r) => ({ grupo: 'Páginas', icono: r.icono, texto: r.titulo, ayuda: r.grupo, hacer: () => ir(r.nombre) }));
        const acc = acciones().filter((a) => !q || coincide(q, a.texto, a.clave)).map((a) => ({ grupo: 'Acciones', ...a }));
        return q ? [...acc, ...paginas] : [...acc.slice(0, 5), ...paginas];
      };
      const buscar = debounce(async (q) => {
        const n = ++consulta;
        const remotos = [];
        const tareas = [];
        const folio = /^#?\d{1,7}$/u.test(q) && estado.permisos.some((p) => p === 'ventas_ver' || p === 'vender');
        if (folio) {
          const id = Number(q.replace('#', ''));
          remotos.push({ grupo: 'Tickets', icono: '🧾', texto: `Ticket #${String(id).padStart(6, '0')}`, ayuda: 'Abrir el detalle de la venta', hacer: () => ir(`ventas/${id}`) });
        }
        if (q.length >= 2 && estado.permisos.includes('productos')) {
          tareas.push(api('/productos', { query: { q, limit: 6 } }).then((r) => r.productos.forEach((p) => remotos.push({
            grupo: 'Productos', icono: p.emoji || '📦', texto: p.nombre, ayuda: `${p.codigo || p.sku || ''}${p.inventariable ? ` · existencia ${p.stock}` : ''}`,
            extra: dinero(p.precio), hacer: () => fichaProducto(p),
          }))).catch(() => {}));
        }
        if (q.length >= 2 && estado.permisos.includes('clientes_ver')) {
          tareas.push(api('/clientes', { query: { q, limit: 5 } }).then((r) => r.forEach((c) => remotos.push({
            grupo: 'Clientes', icono: '👤', texto: c.nombre, ayuda: [c.telefono, c.saldo > 0 ? `debe ${dinero(c.saldo)}` : '', c.puntos ? `${c.puntos} pts` : ''].filter(Boolean).join(' · '),
            hacer: () => ir('clientes'),
          }))).catch(() => {}));
        }
        await Promise.all(tareas);
        if (n !== consulta) return;
        const orden = ['Tickets', 'Acciones', 'Páginas', 'Productos', 'Clientes'];
        resultados = [...locales(q), ...remotos].sort((a, b) => orden.indexOf(a.grupo) - orden.indexOf(b.grupo));
        sel = 0;
        pintar();
      }, 180);
      resultados = locales('');
      pintar();
      inp.addEventListener('input', () => {
        const q = inp.value.trim();
        resultados = locales(q);
        sel = 0;
        pintar();
        buscar(q);
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, resultados.length - 1); pintar(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); pintar(); }
        else if (e.key === 'Enter') { e.preventDefault(); ejecutar(resultados[sel]); }
      });
      cont.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) ejecutar(resultados[Number(b.dataset.i)]); });
      setTimeout(() => inp.focus(), 30);
    },
  });
  abierta = false;
}

async function fichaProducto(p) {
  const op = await modal({
    titulo: `${p.emoji || '📦'} ${p.nombre}`, ancho: 440,
    cuerpo: `<div class="ficha-precio">${esc(dinero(p.precio))}<small>/${esc(p.unidad)}</small></div>
      <dl class="ficha">${[
    ['Código', p.codigo || '—'], ['SKU', p.sku || '—'], ['Categoría', p.categoria || '—'], ['Costo', dinero(p.costo)],
    ['Margen', p.precio > 0 ? `${Math.round((p.precio - p.costo) / p.precio * 100)}%` : '—'],
    ['Existencia', p.inventariable ? `${p.stock} ${p.unidad} (mín. ${p.stock_min})` : 'No lleva inventario'],
    ...(p.precio_mayoreo ? [['Mayoreo', `${dinero(p.precio_mayoreo)} desde ${p.cantidad_mayoreo}`]] : []),
  ].map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join('')}</dl>`,
    acciones: [
      { texto: '🏷 Etiqueta', valor: 'etiqueta' },
      { texto: 'Ver en catálogo', valor: 'catalogo' },
      { texto: 'Cerrar', clase: 'primary', valor: null },
    ],
  });
  if (op === 'etiqueta') ir(`etiquetas/${p.id}`);
  else if (op === 'catalogo') ir('productos');
}

// ---------- Centro de avisos ----------
let ultimosAvisos = [];
export async function refrescarAvisos() {
  if (!estado.usuario) return;
  try { ultimosAvisos = await api('/avisos'); } catch { return; }
  const n = ultimosAvisos.length;
  $$('.campana .contador').forEach((c) => { c.textContent = n > 9 ? '9+' : String(n); c.classList.toggle('oculto', !n); c.classList.toggle('alto', ultimosAvisos.some((a) => a.nivel === 'alto')); });
}
export async function abrirAvisos() {
  await refrescarAvisos();
  const i = await modal({
    titulo: '🔔 Avisos', ancho: 480,
    cuerpo: ultimosAvisos.length ? `<div class="lista-avisos">${ultimosAvisos.map((a, k) => `<button class="aviso nivel-${esc(a.nivel)}" data-k="${k}">
      <span class="ico">${esc(a.icono)}</span><span><b>${esc(a.titulo)}</b><small>${esc(a.detalle)}</small></span></button>`).join('')}</div>`
      : '<div class="vacio">✅ Todo en orden, no hay pendientes.</div>',
    alAbrir: (raiz, cerrar) => $$('[data-k]', raiz).forEach((b) => b.addEventListener('click', () => cerrar(Number(b.dataset.k)))),
  });
  if (Number.isInteger(i)) accionAviso(ultimosAvisos[i]);
}

let intervalo = null;
export function iniciarHerramientas() {
  $$('[data-herr="buscar"]').forEach((b) => b.addEventListener('click', () => abrirPaleta()));
  $$('[data-herr="avisos"]').forEach((b) => b.addEventListener('click', () => abrirAvisos().catch(error)));
  refrescarAvisos();
  clearInterval(intervalo);
  intervalo = setInterval(() => { if (!document.hidden) refrescarAvisos(); }, 120_000);
}

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
    if (!estado.usuario) return;
    e.preventDefault();
    if (!hayModal()) abrirPaleta();
  }
});
window.addEventListener('pos:paleta', () => abrirPaleta());
window.addEventListener('pos:avisos-cambiaron', () => refrescarAvisos());
