// Catálogo de productos: lista, alta/edición, categorías, importación/exportación CSV y etiquetas de anaquel.
import {
  api, descargar, html, crudo, esc, dinero, cantidad, toast, error, modal, formulario, confirmar, tabla, encabezado,
  registrarRuta, puede, estado, debounce, codigoBarrasSvg, imprimirHtml, hoyLocal, $, $$,
} from './core.js';
import {
  modalAbierto, pestanas, fijarHash, paginacion, badgeStock, parsearCsv, aCsv, descargarTexto, normalizar, colorSeguro, leerNumero,
} from './bo-comun.js';

const UNIDADES = [
  { valor: 'pz', texto: 'Pieza (pz)' }, { valor: 'kg', texto: 'Kilogramo (kg)' }, { valor: 'g', texto: 'Gramo (g)' },
  { valor: 'l', texto: 'Litro (l)' }, { valor: 'm', texto: 'Metro (m)' }, { valor: 'caja', texto: 'Caja' }, { valor: 'paq', texto: 'Paquete (paq)' },
];
const IVAS = [{ valor: '0.16', texto: '16 % (general)' }, { valor: '0.08', texto: '8 % (región fronteriza)' }, { valor: '0', texto: '0 % (tasa cero / exento)' }];
const FILTROS = [
  { id: '', texto: 'Activos' }, { id: 'bajo', texto: 'Bajo stock' }, { id: 'agotado', texto: 'Agotados' }, { id: 'inactivos', texto: 'Inactivos' },
];
const COLUMNAS_CSV = ['codigo', 'sku', 'plu', 'nombre', 'categoria', 'unidad', 'precio', 'costo', 'precio_mayoreo', 'cantidad_mayoreo',
  'iva', 'stock', 'stock_min', 'stock_max', 'inventariable'];
const NUMERICAS = new Set(['precio', 'costo', 'precio_mayoreo', 'cantidad_mayoreo', 'iva', 'stock', 'stock_min', 'stock_max']);
const ALIAS = {
  codigo_de_barras: 'codigo', codigo_barras: 'codigo', ean: 'codigo', upc: 'codigo', clave: 'sku', descripcion: 'nombre', producto: 'nombre',
  existencia: 'stock', inventario: 'stock', minimo: 'stock_min', stock_minimo: 'stock_min', maximo: 'stock_max', stock_maximo: 'stock_max',
  precio_venta: 'precio', costo_unitario: 'costo', mayoreo: 'precio_mayoreo', departamento: 'categoria',
};

const margen = (precio, costo) => {
  const p = Number(precio) || 0;
  const c = Number(costo) || 0;
  if (!p) return null;
  return ((p - c) / p) * 100;
};
const margenTexto = (precio, costo) => {
  const m = margen(precio, costo);
  if (m === null || !Number(costo)) return 'Escribe precio y costo para ver el margen';
  return `Margen: ${m.toFixed(1)} % · Ganancia: ${dinero((Number(precio) || 0) - (Number(costo) || 0))} por unidad`;
};

registrarRuta('productos', {
  titulo: 'Productos', icono: '📦', grupo: 'Catálogo', permiso: 'productos',
  render: async (cont, params) => {
    const st = { q: '', categoria: '', filtro: '', offset: 0, limit: 50, filas: [], total: 0 };
    const seleccion = new Map();
    let categorias = [];
    let proveedores = [];
    let tab = params[0] === 'categorias' ? 'categorias' : 'lista';

    const cargarCatalogos = async () => {
      [categorias, proveedores] = await Promise.all([
        api('/categorias'),
        api('/proveedores').catch(() => []),
      ]);
    };
    await cargarCatalogos();

    cont.innerHTML = `${encabezado('Productos', `
      <button class="btn" id="p-importar" type="button">⬆️ Importar CSV</button>
      <button class="btn" id="p-exportar" type="button">⬇️ Exportar CSV</button>
      <button class="btn" id="p-etiquetas" type="button">🏷️ Etiquetas <span class="badge azul" id="p-nsel">0</span></button>
      <button class="btn primary" id="p-nuevo" type="button">＋ Nuevo producto</button>`)}
      <div id="p-tabs"></div><div id="p-panel"></div>`;

    const pintarTabs = () => {
      $('#p-tabs', cont).innerHTML = String(pestanas([{ id: 'lista', texto: 'Productos' }, { id: 'categorias', texto: 'Categorías' }], tab));
      $$('#p-tabs [data-tab]', cont).forEach((b) => b.addEventListener('click', () => {
        tab = b.dataset.tab;
        fijarHash(tab === 'categorias' ? 'productos/categorias' : 'productos');
        pintarTabs();
        pintarPanel();
      }));
    };
    const actualizarSeleccion = () => { $('#p-nsel', cont).textContent = String(seleccion.size); };

    // ------------------------------------------------------------ Lista
    const pintarLista = () => {
      const panel = $('#p-panel', cont);
      panel.innerHTML = html`<div class="toolbar">
          <input type="search" class="buscar" id="p-q" placeholder="Buscar por nombre, código, SKU o PLU…" value="${st.q}" aria-label="Buscar">
          <select id="p-cat" aria-label="Categoría"><option value="">Todas las categorías</option>
            ${categorias.map((c) => html`<option value="${c.id}" ${String(c.id) === st.categoria ? crudo('selected') : ''}>${c.emoji || ''} ${c.nombre}</option>`)}</select>
          <div class="bo-chips">${FILTROS.map((f) => html`<button type="button" class="chip ${f.id === st.filtro ? 'activo' : ''}" data-filtro="${f.id}">${f.texto}</button>`)}</div>
          <span class="espacio"></span>
          <button type="button" class="btn sm ghost" id="p-selpag">☑️ Seleccionar página</button>
          <button type="button" class="btn sm ghost" id="p-limpiarsel">Limpiar selección</button>
        </div>
        <div id="p-lista"><div class="vacio">Cargando…</div></div><div id="p-pag"></div>`.toString();
      const buscar = debounce(() => { st.q = $('#p-q', cont).value.trim(); st.offset = 0; cargar(); }, 300);
      $('#p-q', cont).addEventListener('input', buscar);
      $('#p-cat', cont).addEventListener('change', (e) => { st.categoria = e.target.value; st.offset = 0; cargar(); });
      $$('[data-filtro]', cont).forEach((b) => b.addEventListener('click', () => {
        st.filtro = b.dataset.filtro; st.offset = 0;
        $$('[data-filtro]', cont).forEach((x) => x.classList.toggle('activo', x === b));
        cargar();
      }));
      $('#p-selpag', cont).addEventListener('click', () => {
        st.filas.forEach((p) => seleccion.set(p.id, p));
        actualizarSeleccion(); pintarFilas();
      });
      $('#p-limpiarsel', cont).addEventListener('click', () => { seleccion.clear(); actualizarSeleccion(); pintarFilas(); });
      cargar();
    };

    const cargar = async () => {
      const lista = $('#p-lista', cont);
      if (!lista) return;
      try {
        const r = await api('/productos', { query: { q: st.q, categoria: st.categoria, filtro: st.filtro, limit: st.limit, offset: st.offset } });
        st.filas = r.productos;
        st.total = r.total;
        pintarFilas();
      } catch (e) {
        error(e);
        lista.innerHTML = `<div class="vacio">No se pudo cargar la lista: ${esc(e.message)}</div>`;
      }
    };

    const pintarFilas = () => {
      const lista = $('#p-lista', cont);
      if (!lista) return;
      const vacio = st.q || st.categoria || st.filtro
        ? 'No hay productos con esos filtros'
        : 'Aún no tienes productos. Crea el primero o importa tu catálogo desde un CSV.';
      lista.innerHTML = tabla([
        { titulo: '', clase: 'bo-col-check', valor: (p) => `<input type="checkbox" data-sel="${p.id}" aria-label="Seleccionar para etiqueta" ${seleccion.has(p.id) ? 'checked' : ''}>` },
        { titulo: 'Producto', valor: (p) => html`<div class="bo-prod"><span class="bo-emoji">${p.emoji || '📦'}</span><div><b>${p.nombre}</b>${p.favorito ? crudo(' <span title="Favorito">⭐</span>') : ''}
          <small class="muted">${[p.codigo, p.sku && `SKU ${p.sku}`, p.plu && `PLU ${p.plu}`].filter(Boolean).join(' · ') || 'Sin código'}</small></div></div>`.toString() },
        { titulo: 'Categoría', valor: (p) => esc(p.categoria || '—') },
        { titulo: 'Precio', clase: 'num', valor: (p) => html`<b>${dinero(p.precio)}</b>${p.precio_mayoreo ? html`<small class="muted bo-bloque">May. ${dinero(p.precio_mayoreo)} (${cantidad(p.cantidad_mayoreo, p.unidad)}+)</small>` : ''}`.toString() },
        { titulo: 'Costo', clase: 'num', valor: (p) => esc(dinero(p.costo)) },
        {
          titulo: 'Margen', clase: 'num', valor: (p) => {
            const m = margen(p.precio, p.costo);
            if (m === null || !p.costo) return '<span class="muted">—</span>';
            const cls = m < 0 ? 'rojo' : m < 10 ? 'ambar' : 'verde';
            return `<span class="badge ${cls}">${esc(m.toFixed(1))} %</span>`;
          },
        },
        { titulo: 'Existencia', clase: 'num', valor: (p) => badgeStock(p) },
        { titulo: 'Unidad', valor: (p) => esc(p.unidad) },
        {
          titulo: '', clase: 'num', valor: (p) => `<div class="bo-acciones">
            <button type="button" class="btn sm" data-acc="editar" data-id="${p.id}">Editar</button>
            ${puede('inventario') ? `<a class="btn sm ghost" href="#/inventario/kardex/${p.id}" title="Ver movimientos">Kardex</a>` : ''}
            ${p.activo ? `<button type="button" class="btn sm ghost" data-acc="desactivar" data-id="${p.id}" title="Desactivar">🗑️</button>`
              : `<button type="button" class="btn sm success" data-acc="reactivar" data-id="${p.id}">Reactivar</button>`}</div>`,
        },
      ], st.filas, { vacio, clic: true });
      paginacion($('#p-pag', cont), { offset: st.offset, limit: st.limit, total: st.total, n: st.filas.length }, (o) => { st.offset = o; cargar(); });
    };

    const panelEl = $('#p-panel', cont);
    panelEl.addEventListener('change', (e) => {
      const cb = e.target.closest('[data-sel]');
      if (!cb) return;
      const p = st.filas.find((x) => x.id === Number(cb.dataset.sel));
      if (cb.checked && p) seleccion.set(p.id, p); else seleccion.delete(Number(cb.dataset.sel));
      actualizarSeleccion();
    });
    panelEl.addEventListener('click', async (e) => {
      if (tab !== 'lista') return;
      const b = e.target.closest('[data-acc]');
      if (b) {
        const p = st.filas.find((x) => x.id === Number(b.dataset.id));
        if (!p) return;
        if (b.dataset.acc === 'editar') return editar(p);
        if (b.dataset.acc === 'desactivar') {
          if (!(await confirmar(`¿Desactivar «${p.nombre}»? Ya no aparecerá en la caja; podrás reactivarlo desde «Inactivos».`, { textoOk: 'Desactivar', peligro: true }))) return;
          try { await api(`/productos/${p.id}`, { method: 'DELETE' }); toast('Producto desactivado'); cargar(); } catch (err) { error(err); }
        }
        if (b.dataset.acc === 'reactivar') {
          try { await api(`/productos/${p.id}`, { method: 'PUT', body: { activo: true } }); toast('Producto reactivado'); cargar(); } catch (err) { error(err); }
        }
        return;
      }
      const tr = e.target.closest('#p-lista tr[data-fila]');
      if (tr && !e.target.closest('input, a, button')) editar(st.filas[Number(tr.dataset.fila)]);
    });

    // ------------------------------------------------------------ Alta / edición
    const editar = async (p = null) => {
      const nuevo = !p;
      const v = p || { unidad: 'pz', iva: 0.16, inventariable: 1, precio: '', costo: '' };
      const campos = [
        { nombre: 'nombre', etiqueta: 'Nombre del producto', requerido: true, valor: v.nombre, ancho: 'completo', autofocus: true, placeholder: 'Ej. Refresco de cola 600 ml' },
        { nombre: 'codigo', etiqueta: 'Código de barras', valor: v.codigo, placeholder: 'Escanéalo aquí', ayuda: 'Si no tiene, genera un código interno.' },
        { nombre: 'sku', etiqueta: 'SKU / clave interna', valor: v.sku },
        { nombre: 'plu', etiqueta: 'PLU de báscula', valor: v.plu, placeholder: 'Ej. 101', ayuda: 'Hasta 5 dígitos, para etiquetas de la báscula.' },
        { nombre: 'unidad', etiqueta: 'Unidad de venta', tipo: 'select', opciones: UNIDADES, valor: v.unidad },
        { nombre: 'categoria_id', etiqueta: 'Categoría', tipo: 'select', valor: v.categoria_id ?? '', opciones: [{ valor: '', texto: 'Sin categoría' }, ...categorias.map((c) => ({ valor: c.id, texto: `${c.emoji || ''} ${c.nombre}` }))] },
        { nombre: 'proveedor_id', etiqueta: 'Proveedor', tipo: 'select', valor: v.proveedor_id ?? '', opciones: [{ valor: '', texto: 'Sin proveedor' }, ...proveedores.map((x) => ({ valor: x.id, texto: x.nombre }))] },
        { nombre: 'precio', etiqueta: 'Precio de venta (con IVA)', tipo: 'number', requerido: true, valor: v.precio, placeholder: '0.00' },
        { nombre: 'costo', etiqueta: 'Costo', tipo: 'number', valor: v.costo, placeholder: '0.00', ayuda: margenTexto(v.precio, v.costo) },
        { nombre: 'precio_mayoreo', etiqueta: 'Precio de mayoreo', tipo: 'number', valor: v.precio_mayoreo, placeholder: 'Opcional' },
        { nombre: 'cantidad_mayoreo', etiqueta: 'A partir de (cantidad)', tipo: 'number', valor: v.cantidad_mayoreo, placeholder: 'Ej. 12' },
        { nombre: 'iva', etiqueta: 'IVA', tipo: 'select', opciones: IVAS, valor: String(Number(v.iva ?? 0.16)) },
        { nombre: 'emoji', etiqueta: 'Emoji (botón en caja)', valor: v.emoji, placeholder: 'Ej. 🥤' },
        ...(nuevo ? [{ nombre: 'stock', etiqueta: 'Existencia inicial', tipo: 'number', valor: '', placeholder: '0', ayuda: 'Queda registrada en el kardex.' }] : []),
        { nombre: 'stock_min', etiqueta: 'Stock mínimo', tipo: 'number', valor: v.stock_min ?? '', ayuda: 'Por debajo de esto se marca «bajo stock».' },
        { nombre: 'stock_max', etiqueta: 'Stock máximo', tipo: 'number', valor: v.stock_max ?? '', ayuda: 'Se usa para el pedido sugerido.' },
        { nombre: 'inventariable', etiqueta: 'Llevar inventario de este producto', tipo: 'checkbox', valor: !!v.inventariable, ayuda: 'Desmárcalo para servicios o recargas.' },
        { nombre: 'favorito', etiqueta: 'Mostrar como favorito en la caja', tipo: 'checkbox', valor: !!v.favorito },
      ];
      const promesa = formulario({
        titulo: nuevo ? 'Nuevo producto' : `Editar: ${v.nombre}`, campos, ancho: 720, textoOk: nuevo ? 'Crear producto' : 'Guardar cambios',
        enviar: async (d) => {
          if ((d.precio_mayoreo === null) !== (d.cantidad_mayoreo === null)) throw new Error('Para mayoreo indica el precio y la cantidad mínima');
          if (d.precio_mayoreo !== null && d.precio_mayoreo > d.precio) throw new Error('El precio de mayoreo debe ser menor al precio normal');
          if (d.stock_max && d.stock_min && d.stock_max < d.stock_min) throw new Error('El stock máximo no puede ser menor al mínimo');
          const body = {
            ...d, iva: Number(d.iva), categoria_id: d.categoria_id || null, proveedor_id: d.proveedor_id || null,
            codigo: d.codigo || null, sku: d.sku || null, plu: d.plu || null, emoji: d.emoji || null, costo: d.costo ?? 0,
          };
          if (nuevo) {
            const r = await api('/productos', { method: 'POST', body });
            toast(`Producto «${r.nombre}» creado`);
            return r;
          }
          delete body.stock;
          const r = await api(`/productos/${p.id}`, { method: 'PUT', body });
          if (seleccion.has(r.id)) seleccion.set(r.id, r);
          toast('Cambios guardados');
          return r;
        },
      });
      // Mejoras del formulario: generar código y margen en vivo.
      const raiz = modalAbierto();
      if (raiz) {
        const inCodigo = $('#f_codigo', raiz);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn sm ghost bo-generar';
        btn.textContent = '⚙️ Generar código interno';
        btn.addEventListener('click', async (e) => {
          e.preventDefault();
          try { inCodigo.value = (await api('/productos/codigo-interno')).codigo; } catch (err) { error(err); }
        });
        inCodigo.after(btn);
        const inPrecio = $('#f_precio', raiz);
        const inCosto = $('#f_costo', raiz);
        const ayuda = inCosto.parentElement.querySelector('small');
        const act = () => { ayuda.textContent = margenTexto(leerNumero(inPrecio.value), leerNumero(inCosto.value)); };
        inPrecio.addEventListener('input', act);
        inCosto.addEventListener('input', act);
      }
      const r = await promesa;
      if (r) { await cargarCatalogos(); if (tab === 'lista') cargar(); }
    };

    // ------------------------------------------------------------ Categorías
    const pintarCategorias = async () => {
      const panel = $('#p-panel', cont);
      panel.innerHTML = `<div class="toolbar"><span class="muted">Las categorías agrupan los productos en la caja y en los reportes.</span>
        <span class="espacio"></span><button type="button" class="btn primary" id="c-nueva">＋ Nueva categoría</button></div><div id="c-lista"></div>`;
      $('#c-nueva', cont).addEventListener('click', () => editarCategoria());
      try {
        categorias = await api('/categorias');
        $('#c-lista', cont).innerHTML = tabla([
          { titulo: 'Categoría', valor: (c) => html`<span class="bo-color" style="background:${colorSeguro(c.color)}"></span> ${c.emoji || ''} <b>${c.nombre}</b>`.toString() },
          { titulo: 'Productos activos', clase: 'num', valor: (c) => esc(c.productos) },
          { titulo: 'Orden', clase: 'num', valor: (c) => esc(c.orden) },
          {
            titulo: '', clase: 'num', valor: (c) => `<div class="bo-acciones"><button type="button" class="btn sm" data-cat-ed="${c.id}">Editar</button>
              <button type="button" class="btn sm ghost" data-cat-del="${c.id}" title="Eliminar">🗑️</button></div>`,
          },
        ], categorias, { vacio: 'Sin categorías. Crea la primera para organizar tu catálogo.' });
        $$('[data-cat-ed]', cont).forEach((b) => b.addEventListener('click', () => editarCategoria(categorias.find((c) => c.id === Number(b.dataset.catEd)))));
        $$('[data-cat-del]', cont).forEach((b) => b.addEventListener('click', async () => {
          const c = categorias.find((x) => x.id === Number(b.dataset.catDel));
          const msg = c.productos ? `«${c.nombre}» tiene ${c.productos} productos; quedarán sin categoría. ¿Eliminarla?` : `¿Eliminar la categoría «${c.nombre}»?`;
          if (!(await confirmar(msg, { textoOk: 'Eliminar', peligro: true }))) return;
          try { await api(`/categorias/${c.id}`, { method: 'DELETE' }); toast('Categoría eliminada'); pintarCategorias(); } catch (e) { error(e); }
        }));
      } catch (e) { error(e); $('#c-lista', cont).innerHTML = `<div class="vacio">${esc(e.message)}</div>`; }
    };
    const editarCategoria = async (c = null) => {
      const r = await formulario({
        titulo: c ? `Editar categoría: ${c.nombre}` : 'Nueva categoría', ancho: 480,
        campos: [
          { nombre: 'nombre', etiqueta: 'Nombre', requerido: true, valor: c?.nombre, ancho: 'completo', autofocus: true, placeholder: 'Ej. Lácteos' },
          { nombre: 'emoji', etiqueta: 'Emoji', valor: c?.emoji || '🛒' },
          { nombre: 'color', etiqueta: 'Color', tipo: 'color', valor: colorSeguro(c?.color) },
          { nombre: 'orden', etiqueta: 'Orden en la caja', tipo: 'number', valor: c?.orden ?? 0, ayuda: 'Las de número menor aparecen primero.' },
        ],
        enviar: async (d) => {
          const body = { ...d, orden: Math.round(d.orden || 0) };
          if (c) await api(`/categorias/${c.id}`, { method: 'PUT', body });
          else await api('/categorias', { method: 'POST', body });
          toast(c ? 'Categoría actualizada' : 'Categoría creada');
          return true;
        },
      });
      if (r) pintarCategorias();
    };

    const pintarPanel = () => (tab === 'categorias' ? pintarCategorias() : pintarLista());

    // ------------------------------------------------------------ Acciones de cabecera
    $('#p-nuevo', cont).addEventListener('click', () => editar());
    $('#p-exportar', cont).addEventListener('click', async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try { await descargar('/productos/exportar'); toast('Exportación lista'); } catch (err) { error(err); } finally { b.disabled = false; }
    });
    $('#p-importar', cont).addEventListener('click', async () => {
      if (await importarCsv()) { await cargarCatalogos(); pintarPanel(); }
    });
    $('#p-etiquetas', cont).addEventListener('click', () => {
      if (!seleccion.size) return toast('Marca los productos en la lista (casilla a la izquierda) para imprimir sus etiquetas', 'aviso', 4500);
      imprimirEtiquetas([...seleccion.values()]);
    });

    pintarTabs();
    pintarPanel();
  },
});

// ====================================================================== Importar CSV
function plantillaCsv() {
  descargarTexto('plantilla_productos.csv', aCsv([
    COLUMNAS_CSV,
    ['7501055300075', 'REF-600', '', 'Refresco de cola 600 ml', 'Bebidas', 'pz', '18.50', '13.20', '17.00', '12', '16', '48', '12', '96', 'si'],
    ['', 'JAM-01', '101', 'Jamón de pavo', 'Salchichonería', 'kg', '159.00', '112.00', '', '', '0', '5.500', '2', '10', 'si'],
    ['', 'REC-50', '', 'Recarga tiempo aire $50', 'Servicios', 'pz', '50', '48.50', '', '', '0', '', '', '', 'no'],
  ]));
}

function limpiarNumero(v) {
  let s = String(v).replace(/[$\s%]/gu, '');
  if (s.includes(',') && !s.includes('.')) s = s.replace(',', '.');
  else s = s.replace(/,/gu, '');
  return s;
}

function interpretarCsv(texto) {
  const filas = parsearCsv(texto);
  if (filas.length < 2) throw new Error('El archivo no tiene filas de datos (la primera fila deben ser los encabezados)');
  const enc = filas[0].map((h) => { const n = normalizar(h).replace(/[\s-]+/gu, '_'); return ALIAS[n] || n; });
  const reconocidas = [...new Set(enc.filter((h) => COLUMNAS_CSV.includes(h)))];
  const ignoradas = filas[0].filter((h, i) => h.trim() && !COLUMNAS_CSV.includes(enc[i]));
  if (!reconocidas.includes('nombre') || !reconocidas.includes('precio')) {
    throw new Error('El CSV debe tener al menos las columnas «nombre» y «precio». Descarga la plantilla para ver el formato.');
  }
  const productos = filas.slice(1).map((f) => {
    const o = {};
    enc.forEach((h, i) => {
      if (!COLUMNAS_CSV.includes(h) || o[h] !== undefined) return;
      // El CSV exportado antepone ' a valores que empiezan con = + - @ (protección contra fórmulas de Excel): se quita.
      const v = String(f[i] ?? '').trim().replace(/^'(?=[=+\-@])/u, '');
      if (v === '') return;
      o[h] = NUMERICAS.has(h) ? limpiarNumero(v) : v;
    });
    if (o.unidad) o.unidad = o.unidad.toLowerCase();
    return o;
  });
  return { productos, reconocidas, ignoradas };
}

function importarCsv() {
  let datos = null;
  return modal({
    titulo: 'Importar productos desde CSV', ancho: 900,
    cuerpo: `<div class="bo-importar">
      <p class="muted">Sube un archivo CSV (separado por comas o punto y coma, como lo guarda Excel). La primera fila deben ser los encabezados.
      Si el código de barras o el SKU ya existen, el producto <b>se actualiza</b>; si no, <b>se crea</b>. Las categorías nuevas se crean solas.</p>
      <p class="muted"><b>Columnas:</b> ${COLUMNAS_CSV.map((c) => `<code>${c}</code>`).join(' ')}. Solo «nombre» y «precio» son obligatorias.
      Incluye siempre «unidad» si actualizas productos a granel (si falta, se toma «pz»).</p>
      <label class="field"><span>Archivo CSV</span><input type="file" accept=".csv,text/csv,text/plain" id="imp-archivo"></label>
      <div id="imp-vista"></div></div>`,
    acciones: [
      { texto: 'Cancelar', clase: 'ghost' },
      { texto: '⬇️ Descargar plantilla', accion: () => plantillaCsv() },
      {
        texto: 'Importar', clase: 'primary', accion: async (cerrar, raiz) => {
          if (!datos?.productos.length) return toast('Primero elige un archivo CSV válido', 'error');
          const total = datos.productos.length;
          if (!(await confirmar(`Se importarán ${total.toLocaleString('es-MX')} filas. ¿Continuar?`, { textoOk: 'Importar' }))) return;
          const vista = $('#imp-vista', raiz);
          const res = { creados: 0, actualizados: 0, errores: [] };
          const LOTE = 1000;
          for (let i = 0; i < total; i += LOTE) {
            vista.innerHTML = `<div class="vacio">Importando… ${Math.min(i + LOTE, total).toLocaleString('es-MX')} de ${total.toLocaleString('es-MX')}</div>`;
            try {
              const r = await api('/productos/importar', { method: 'POST', body: { productos: datos.productos.slice(i, i + LOTE) } });
              res.creados += r.creados;
              res.actualizados += r.actualizados;
              res.errores.push(...r.errores.map((x) => ({ ...x, fila: x.fila + i })));
            } catch (e) {
              res.errores.push({ fila: `${i + 2}–${Math.min(i + LOTE, total) + 1}`, error: `Lote rechazado: ${e.message}` });
            }
          }
          cerrar(true);
          resumenImportacion(res);
        },
      },
    ],
    alAbrir: (raiz) => {
      $('#imp-archivo', raiz).addEventListener('change', async (e) => {
        const vista = $('#imp-vista', raiz);
        datos = null;
        const f = e.target.files[0];
        if (!f) { vista.innerHTML = ''; return; }
        if (f.size > 8_000_000) { vista.innerHTML = '<div class="vacio">El archivo es demasiado grande (máx. 8 MB).</div>'; return; }
        try {
          let texto = await f.text();
          // Si no es UTF-8 válido (Excel en Windows guarda en ANSI), reintenta como Windows-1252.
          if (texto.includes('�')) texto = new TextDecoder('windows-1252').decode(await f.arrayBuffer());
          datos = interpretarCsv(texto);
          const sinNombre = datos.productos.filter((p) => !p.nombre || !p.precio).length;
          const muestra = datos.productos.slice(0, 8);
          const cols = COLUMNAS_CSV.filter((c) => datos.reconocidas.includes(c));
          vista.innerHTML = html`<div class="bo-resumen-imp">
            <span class="badge azul">${datos.productos.length.toLocaleString('es-MX')} filas</span>
            <span class="badge verde">${cols.length} columnas reconocidas</span>
            ${datos.ignoradas.length ? html`<span class="badge ambar" title="${datos.ignoradas.join(', ')}">${datos.ignoradas.length} columnas ignoradas</span>` : ''}
            ${sinNombre ? html`<span class="badge rojo">${sinNombre} filas sin nombre o precio (se reportarán como error)</span>` : ''}
            ${datos.productos.length > 5000 ? html`<span class="badge ambar">Se enviará en lotes de 1,000</span>` : ''}
          </div><h3 class="bo-subtitulo">Vista previa (primeras ${muestra.length} filas)</h3>`.toString()
            + tabla(cols.map((c) => ({ titulo: c, clase: NUMERICAS.has(c) ? 'num' : '', valor: (p) => esc(p[c] ?? '') })), muestra);
        } catch (err) {
          vista.innerHTML = `<div class="vacio">${esc(err.message)}</div>`;
        }
      });
    },
  });
}

function resumenImportacion(r) {
  modal({
    titulo: 'Resultado de la importación', ancho: 620,
    cuerpo: html`<div class="kpis">
        <div class="kpi"><div class="etq">Creados</div><div class="val">${r.creados.toLocaleString('es-MX')}</div></div>
        <div class="kpi"><div class="etq">Actualizados</div><div class="val">${r.actualizados.toLocaleString('es-MX')}</div></div>
        <div class="kpi"><div class="etq">Con error</div><div class="val ${r.errores.length ? 'baja' : ''}">${r.errores.length.toLocaleString('es-MX')}</div></div>
      </div>
      ${r.errores.length ? crudo(`<h3 class="bo-subtitulo">Filas con error</h3>${tabla([
        { titulo: 'Fila', clase: 'num', valor: (e) => esc(e.fila) }, { titulo: 'Error', valor: (e) => esc(e.error) },
      ], r.errores)}<p class="muted">El número de fila corresponde al renglón del archivo (la fila 1 son los encabezados). El servidor reporta como máximo 100 errores por lote.</p>`)
        : crudo('<p class="muted">Todas las filas se importaron correctamente.</p>')}`.toString(),
    acciones: [{ texto: 'Listo', clase: 'primary' }],
  });
}

// ====================================================================== Etiquetas de anaquel
function etiquetaHtml(p, { mayoreo, tienda }) {
  const [ent, dec] = Number(p.precio || 0).toFixed(2).split('.');
  const unidad = p.unidad && p.unidad !== 'pz' ? `por ${p.unidad}` : '';
  return html`<div class="etiqueta">
    <div class="et-nombre">${p.nombre}</div>
    <div class="et-precio"><span class="et-signo">$</span>${Number(ent).toLocaleString('es-MX')}<span class="et-cent">.${dec}</span></div>
    ${unidad ? html`<div class="et-unidad">${unidad}</div>` : ''}
    ${mayoreo && p.precio_mayoreo ? html`<div class="et-mayoreo">Mayoreo ${dinero(p.precio_mayoreo)} desde ${cantidad(p.cantidad_mayoreo, p.unidad)}</div>` : ''}
    <div class="et-barras">${p.codigo ? crudo(codigoBarrasSvg(p.codigo, { alto: 32, modulo: 1.5 })) : html`<div class="sin-barras">${p.sku || p.plu || ''}</div>`}</div>
    <div class="et-pie">${tienda} · ${hoyLocal().split('-').reverse().join('/')}</div>
  </div>`.toString();
}

function imprimirEtiquetas(productos) {
  modal({
    titulo: `Etiquetas de anaquel (${productos.length})`, ancho: 640,
    cuerpo: html`<p class="muted">Se imprimen en hoja carta, 3 columnas. Ajusta cuántas copias quieres de cada producto.</p>
      <div class="tabla-cont"><table class="tabla"><thead><tr><th>Producto</th><th class="num">Precio</th><th class="num">Copias</th></tr></thead><tbody>
      ${productos.map((p) => html`<tr><td>${p.emoji || '📦'} ${p.nombre}<small class="muted bo-bloque">${p.codigo || 'Sin código de barras'}</small></td>
        <td class="num">${dinero(p.precio)}</td><td class="num"><input type="number" min="0" max="99" value="1" class="bo-copias" data-id="${p.id}" aria-label="Copias"></td></tr>`)}
      </tbody></table></div>
      <label class="check" style="margin-top:12px"><input type="checkbox" id="et-mayoreo" checked> Mostrar precio de mayoreo cuando exista</label>`.toString(),
    acciones: [
      { texto: 'Cancelar', clase: 'ghost' },
      {
        texto: '🖨️ Imprimir', clase: 'primary', accion: (cerrar, raiz) => {
          const opciones = { mayoreo: $('#et-mayoreo', raiz).checked, tienda: estado.tienda.tienda_nombre || '' };
          const piezas = [];
          for (const p of productos) {
            const n = Math.min(Math.max(Math.round(Number($(`.bo-copias[data-id="${p.id}"]`, raiz).value) || 0), 0), 99);
            for (let i = 0; i < n; i++) piezas.push(etiquetaHtml(p, opciones));
          }
          if (!piezas.length) return toast('Indica al menos una copia', 'error');
          imprimirHtml(`<div class="etiquetas">${piezas.join('')}</div>`, { ancho: 'carta', titulo: 'Etiquetas de anaquel' });
          cerrar(true);
        },
      },
    ],
  });
}
