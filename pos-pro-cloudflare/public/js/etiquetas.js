// Etiquetas de precio para anaquel con código de barras (EAN-13/EAN-8/Code 128), en rollo o en hoja carta.
import {
  api, esc, dinero, hoyLocal, estado, registrarRuta, encabezado, toast, error, debounce, $, $$,
} from './core.js';
import { svgBarras } from './barras.js';

const TAMANOS = {
  chica: { nombre: 'Chica 38 × 25 mm', w: 38, h: 25, precio: 5.2, nombreMm: 2.6 },
  mediana: { nombre: 'Mediana 50 × 30 mm', w: 50, h: 30, precio: 7, nombreMm: 3 },
  grande: { nombre: 'Anaquel 70 × 40 mm', w: 70, h: 40, precio: 10.5, nombreMm: 3.6 },
};
const CLAVE = 'pos_etiquetas_cfg';
let seleccion = []; // [{ p, copias }]

function barras(codigo, altoMm) {
  if (!codigo) return '';
  try { return svgBarras(codigo, { alto: 40, modulo: 2, texto: true }).replace('<svg ', `<svg style="height:${altoMm}mm;width:auto;max-width:100%" `); } catch { return `<div class="et-codigo">${esc(codigo)}</div>`; }
}

/** HTML de una etiqueta con medidas reales en milímetros. */
function etiquetaHtml(p, o) {
  const t = TAMANOS[o.tamano];
  const [ent, dec] = dinero(p.precio).split('.');
  const altoBarras = t.h * (o.barras ? 0.32 : 0);
  return `<div class="et" style="width:${t.w}mm;height:${t.h}mm">
    ${o.tienda ? `<div class="et-tienda">${esc(estado.tienda.tienda_nombre)}</div>` : ''}
    <div class="et-nombre" style="font-size:${t.nombreMm}mm">${esc(p.nombre)}</div>
    <div class="et-precio" style="font-size:${t.precio}mm">${esc(ent)}<sup>.${esc(dec || '00')}</sup>${p.unidad !== 'pz' ? `<small>/${esc(p.unidad)}</small>` : ''}</div>
    ${o.mayoreo && p.precio_mayoreo ? `<div class="et-mayoreo">Mayoreo ${esc(dinero(p.precio_mayoreo))} desde ${esc(String(p.cantidad_mayoreo))}</div>` : ''}
    ${o.barras ? `<div class="et-barras">${barras(p.codigo || p.sku || p.plu, altoBarras)}</div>` : ''}
    ${o.fecha ? `<div class="et-fecha">${esc(hoyLocal().split('-').reverse().join('/'))}</div>` : ''}
  </div>`;
}

const CSS_ETIQUETAS = `
  .et { box-sizing: border-box; border: 0.2mm dashed #999; padding: 1.2mm 1.6mm; display: flex; flex-direction: column; align-items: center;
    justify-content: space-between; overflow: hidden; font-family: Arial, Helvetica, sans-serif; color: #000; background: #fff; text-align: center; break-inside: avoid; }
  .et-tienda { font-size: 2mm; text-transform: uppercase; letter-spacing: .2mm; color: #444; }
  .et-nombre { font-weight: 700; line-height: 1.1; max-height: 2.3em; overflow: hidden; }
  .et-precio { font-weight: 900; line-height: 1; letter-spacing: -.2mm; }
  .et-precio sup { font-size: .5em; vertical-align: .7em; }
  .et-precio small { font-size: .35em; font-weight: 700; }
  .et-mayoreo { font-size: 2.2mm; font-weight: 700; background: #000; color: #fff; padding: .2mm 1.2mm; border-radius: 1mm; }
  .et-barras { line-height: 0; max-width: 100%; }
  .et-codigo { font: 2.4mm monospace; }
  .et-fecha { font-size: 1.8mm; color: #555; align-self: flex-end; }
`;

function imprimir(o) {
  const t = TAMANOS[o.tamano];
  const todas = seleccion.flatMap(({ p, copias }) => Array.from({ length: copias }, () => etiquetaHtml(p, o)));
  if (!todas.length) return toast('Agrega al menos un producto', 'aviso');
  const rollo = o.hoja === 'rollo';
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.append(iframe);
  const doc = iframe.contentDocument;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>Etiquetas</title><style>
    @page { size: ${rollo ? `${t.w}mm ${t.h}mm` : 'letter'}; margin: ${rollo ? '0' : '8mm'}; }
    body { margin: 0; } ${CSS_ETIQUETAS}
    ${rollo ? '.et { border: 0; page-break-after: always; }' : '.hoja { display: flex; flex-wrap: wrap; gap: 1mm; }'}
  </style></head><body>${rollo ? todas.join('') : `<div class="hoja">${todas.join('')}</div>`}</body></html>`);
  doc.close();
  setTimeout(() => { iframe.contentWindow.focus(); iframe.contentWindow.print(); setTimeout(() => iframe.remove(), 60_000); }, 300);
}

registrarRuta('etiquetas', {
  titulo: 'Etiquetas', icono: '🏷', grupo: 'Catálogo', permiso: 'productos',
  render: async (cont, params) => {
    const o = { tamano: 'mediana', hoja: 'carta', barras: true, mayoreo: true, fecha: false, tienda: false, ...JSON.parse(localStorage.getItem(CLAVE) || '{}') };
    const { productos } = await api('/productos', { query: { limit: 1000 } });
    const porId = new Map(productos.map((p) => [p.id, p]));
    const agregar = (p, copias = 1) => {
      const ya = seleccion.find((s) => s.p.id === p.id);
      if (ya) ya.copias += copias; else seleccion.push({ p, copias });
    };
    if (params[0] && porId.has(Number(params[0]))) { seleccion = seleccion.filter((s) => s.p.id !== Number(params[0])); agregar(porId.get(Number(params[0]))); }
    seleccion = seleccion.map((s) => ({ ...s, p: porId.get(s.p.id) || s.p })); // precios al día

    const desde = hoyLocal(-7);
    const recientes = productos.filter((p) => String(p.actualizado || '').slice(0, 10) >= desde);
    const categorias = [...new Map(productos.filter((p) => p.categoria).map((p) => [p.categoria_id, p.categoria])).entries()];
    cont.innerHTML = `${encabezado('Etiquetas de precio', '<button class="btn primary" id="et-imprimir">🖨 Imprimir</button>')}
      <div class="et-layout">
        <section class="card">
          <h2>1. ¿Qué productos?</h2>
          <input type="search" id="et-q" placeholder="Busca por nombre o escanea el código y presiona Enter" autocomplete="off">
          <div id="et-res" class="et-res"></div>
          <div class="acciones-fila">
            <button class="btn sm" id="et-recientes">🕑 Cambiados esta semana (${recientes.length})</button>
            <select id="et-cat" class="sm"><option value="">📂 Toda una categoría…</option>${categorias.map(([id, n]) => `<option value="${id}">${esc(n)}</option>`).join('')}</select>
            <button class="btn sm ghost" id="et-limpiar">Vaciar</button>
          </div>
          <div id="et-sel"></div>
        </section>
        <section class="card">
          <h2>2. ¿Cómo?</h2>
          <div class="form-grid">
            <label class="field"><span>Tamaño</span><select id="et-tam">${Object.entries(TAMANOS).map(([k, t]) => `<option value="${k}" ${o.tamano === k ? 'selected' : ''}>${esc(t.nombre)}</option>`).join('')}</select></label>
            <label class="field"><span>Papel</span><select id="et-hoja"><option value="carta" ${o.hoja === 'carta' ? 'selected' : ''}>Hoja carta (varias por hoja)</option><option value="rollo" ${o.hoja === 'rollo' ? 'selected' : ''}>Rollo de etiquetas (una por etiqueta)</option></select></label>
          </div>
          <div class="acciones-fila">${[['barras', 'Código de barras'], ['mayoreo', 'Precio de mayoreo'], ['tienda', 'Nombre de la tienda'], ['fecha', 'Fecha']].map(([k, t]) =>
    `<label class="check"><input type="checkbox" data-op="${k}" ${o[k] ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div>
          <h2 style="margin-top:14px">Vista previa <small class="muted" id="et-cuenta"></small></h2>
          <div class="et-vista" id="et-vista"></div>
        </section>
      </div>
      <style>${CSS_ETIQUETAS}</style>`;

    const guardar = () => localStorage.setItem(CLAVE, JSON.stringify(o));
    const pintar = () => {
      const total = seleccion.reduce((s, x) => s + x.copias, 0);
      $('#et-cuenta', cont).textContent = total ? `· ${total} etiqueta${total === 1 ? '' : 's'}` : '';
      $('#et-sel', cont).innerHTML = seleccion.length ? `<div class="et-lista">${seleccion.map((s, i) => `<div class="et-fila">
        <span>${esc(s.p.emoji || '📦')} ${esc(s.p.nombre)} <small class="muted">${esc(dinero(s.p.precio))}</small></span>
        <span class="copias"><button class="btn sm" data-menos="${i}">−</button><b>${s.copias}</b><button class="btn sm" data-mas="${i}">+</button>
        <button class="btn sm ghost" data-quitar="${i}" title="Quitar">✕</button></span></div>`).join('')}</div>`
        : '<div class="vacio chico">Agrega productos buscándolos arriba o con los atajos.</div>';
      $('#et-vista', cont).innerHTML = seleccion.slice(0, 12).map((s) => etiquetaHtml(s.p, o)).join('') || '<div class="muted">Aquí verás cómo quedan.</div>';
      $$('[data-mas]', cont).forEach((b) => b.addEventListener('click', () => { seleccion[Number(b.dataset.mas)].copias++; pintar(); }));
      $$('[data-menos]', cont).forEach((b) => b.addEventListener('click', () => { const s = seleccion[Number(b.dataset.menos)]; s.copias = Math.max(1, s.copias - 1); pintar(); }));
      $$('[data-quitar]', cont).forEach((b) => b.addEventListener('click', () => { seleccion.splice(Number(b.dataset.quitar), 1); pintar(); }));
    };
    const q = $('#et-q', cont);
    const res = $('#et-res', cont);
    const filtrar = (t) => {
      t = t.trim().toLowerCase();
      if (!t) { res.innerHTML = ''; return []; }
      const l = productos.filter((p) => p.codigo === t || p.sku?.toLowerCase() === t || p.plu === t || p.nombre.toLowerCase().includes(t)).slice(0, 8);
      res.innerHTML = l.map((p) => `<button class="res-mini" data-add="${p.id}">${esc(p.emoji || '📦')} ${esc(p.nombre)} <b>${esc(dinero(p.precio))}</b></button>`).join('') || '<small class="muted">Sin resultados</small>';
      $$('[data-add]', res).forEach((b) => b.addEventListener('click', () => { agregar(porId.get(Number(b.dataset.add))); q.value = ''; res.innerHTML = ''; pintar(); q.focus(); }));
      return l;
    };
    q.addEventListener('input', debounce(() => filtrar(q.value), 120));
    q.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const l = filtrar(q.value);
      if (l.length === 1 || (l[0] && l[0].codigo === q.value.trim())) { agregar(l[0]); q.value = ''; res.innerHTML = ''; pintar(); }
    });
    $('#et-recientes', cont).addEventListener('click', () => { if (!recientes.length) return toast('Ningún producto cambió esta semana', 'aviso'); recientes.forEach((p) => agregar(p)); pintar(); });
    $('#et-cat', cont).addEventListener('change', (e) => { const id = Number(e.target.value); if (id) productos.filter((p) => p.categoria_id === id).forEach((p) => agregar(p)); e.target.value = ''; pintar(); });
    $('#et-limpiar', cont).addEventListener('click', () => { seleccion = []; pintar(); });
    $('#et-tam', cont).addEventListener('change', (e) => { o.tamano = e.target.value; guardar(); pintar(); });
    $('#et-hoja', cont).addEventListener('change', (e) => { o.hoja = e.target.value; guardar(); });
    $$('[data-op]', cont).forEach((c) => c.addEventListener('change', () => { o[c.dataset.op] = c.checked; guardar(); pintar(); }));
    $('#et-imprimir', cont).addEventListener('click', () => { try { imprimir(o); } catch (e) { error(e); } });
    pintar();
    setTimeout(() => q.focus(), 50);
  },
});
