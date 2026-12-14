// Verificador de precios: pantalla para que el cliente escanee un producto y vea su precio y promociones.
import {
  api, esc, dinero, hoyLocal, registrarRuta, ir, $, $$,
} from './core.js';

const normal = (t) => String(t || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function promoDe(p, promos) {
  const hoy = hoyLocal();
  return promos.find((x) => (x.alcance === 'producto' ? x.producto_id === p.id : x.alcance === 'categoria' ? x.categoria_id === p.categoria_id : x.alcance === 'todo')
    && (!x.inicio || x.inicio <= hoy) && (!x.fin || x.fin >= hoy));
}
function textoPromo(x) {
  if (!x) return '';
  if (x.tipo === 'nxm' || (x.lleva && x.paga)) return `Lleva ${x.lleva}, paga ${x.paga}`;
  if (x.tipo === 'porcentaje') return `${x.valor}% de descuento`;
  if (x.tipo === 'monto') return `${dinero(x.valor)} de descuento`;
  return x.nombre;
}

registrarRuta('verificador', {
  titulo: 'Verificador de precios', icono: '🔎', grupo: 'Catálogo', permiso: 'vender', pantallaCompleta: true,
  render: async (cont) => {
    let cat = await api('/catalogo');
    let timer = null;
    cont.innerHTML = `<div class="verificador">
      <div class="vf-barra"><span class="vf-tienda">${esc(cat.tienda.tienda_nombre)}</span>
        <span><button class="btn sm ghost" id="vf-full">⛶ Pantalla completa</button> <button class="btn sm ghost" id="vf-salir">Salir</button></span></div>
      <div class="vf-centro" id="vf-centro"></div>
      <input id="vf-q" class="vf-input" placeholder="Escanea el código de barras o escribe el producto" autocomplete="off" inputmode="search">
    </div>`;
    const centro = $('#vf-centro', cont);
    const q = $('#vf-q', cont);
    const bienvenida = () => {
      centro.innerHTML = `<div class="vf-bienvenida"><div class="vf-icono">📷</div><h1>Consulta aquí el precio</h1><p>Pasa el código de barras del producto por el lector</p></div>`;
    };
    const mostrar = (p) => {
      const promo = promoDe(p, cat.promociones || []);
      const [ent, dec] = dinero(p.precio).split('.');
      centro.innerHTML = `<div class="vf-producto">
        <div class="vf-emoji">${esc(p.emoji || '🛒')}</div>
        <h1>${esc(p.nombre)}</h1>
        <div class="vf-precio">${esc(ent)}<sup>.${esc(dec)}</sup>${p.unidad !== 'pz' ? `<small>/${esc(p.unidad)}</small>` : ''}</div>
        ${p.precio_mayoreo ? `<div class="vf-chip">Mayoreo: ${esc(dinero(p.precio_mayoreo))} llevando ${esc(String(p.cantidad_mayoreo))} o más</div>` : ''}
        ${promo ? `<div class="vf-chip promo">🔥 ${esc(textoPromo(promo))}</div>` : ''}
        ${p.inventariable && p.stock <= 0 ? '<div class="vf-chip agotado">Agotado por el momento</div>' : ''}
      </div>`;
    };
    const buscar = (t) => {
      t = t.trim();
      if (!t) return;
      clearTimeout(timer);
      const exacto = cat.productos.find((p) => p.codigo === t || p.plu === t || (p.sku && p.sku.toLowerCase() === t.toLowerCase()));
      if (exacto) mostrar(exacto);
      else {
        const n = normal(t);
        const l = cat.productos.filter((p) => normal(p.nombre).includes(n)).slice(0, 6);
        if (l.length === 1) mostrar(l[0]);
        else if (l.length) {
          centro.innerHTML = `<div class="vf-lista">${l.map((p) => `<button data-id="${p.id}"><span>${esc(p.emoji || '🛒')} ${esc(p.nombre)}</span><b>${esc(dinero(p.precio))}</b></button>`).join('')}</div>`;
          $$('[data-id]', centro).forEach((b) => b.addEventListener('click', () => { mostrar(cat.productos.find((p) => p.id === Number(b.dataset.id))); q.focus(); }));
        } else centro.innerHTML = `<div class="vf-bienvenida"><div class="vf-icono">🤔</div><h1>No encontramos «${esc(t)}»</h1><p>Pregunta en caja, con gusto te ayudamos.</p></div>`;
      }
      timer = setTimeout(bienvenida, 12_000);
    };
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); buscar(q.value); q.value = ''; } });
    // El lector siempre escribe en el campo aunque el cliente toque la pantalla.
    const enfocar = () => { if (document.activeElement !== q && !document.querySelector('.modal-fondo')) q.focus(); };
    const foco = setInterval(enfocar, 1500);
    const refresco = setInterval(async () => { try { cat = await api('/catalogo'); } catch { /* sin conexión: sigue con el que tiene */ } }, 5 * 60_000);
    $('#vf-full', cont).addEventListener('click', () => (document.fullscreenElement ? document.exitFullscreen() : cont.requestFullscreen?.()));
    $('#vf-salir', cont).addEventListener('click', () => ir('venta'));
    bienvenida();
    enfocar();
    return { salir: () => { clearInterval(foco); clearInterval(refresco); clearTimeout(timer); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); } };
  },
});
