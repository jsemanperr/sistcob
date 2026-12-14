// Inventario: resumen, ajustes, kardex, entrada de mercancía y pedido sugerido.
import {
  api, html, crudo, esc, dinero, cantidad, numeroFmt, fecha, hoyLocal, toast, error, modal, confirmar, tabla, encabezado,
  registrarRuta, puede, estado, imprimirHtml, esGranel, r2, r3, $, $$,
} from './core.js';
import { pestanas, fijarHash, paginacion, badgeStock, buscadorProducto, copiarTexto, leerNumero } from './bo-comun.js';

const TIPOS_KARDEX = {
  inicial: ['Inicial', 'azul'], venta: ['Venta', ''], devolucion: ['Devolución', 'verde'], cancelacion: ['Cancelación', 'verde'],
  compra: ['Compra', 'verde'], entrada: ['Entrada', 'verde'], ajuste: ['Ajuste', 'ambar'], merma: ['Merma', 'rojo'], conteo: ['Conteo físico', 'azul'],
};
const TIPOS_AJUSTE = [
  { id: 'entrada', texto: '➕ Entrada', etiqueta: 'Cantidad que entra', motivos: ['Devolución de cliente', 'Regalo de proveedor', 'Traspaso de bodega', 'Corrección'] },
  { id: 'salida', texto: '➖ Salida', etiqueta: 'Cantidad que sale', motivos: ['Consumo interno', 'Traspaso a otra sucursal', 'Devolución a proveedor', 'Corrección'] },
  { id: 'merma', texto: '🗑️ Merma', etiqueta: 'Cantidad perdida', motivos: ['Caducado', 'Dañado / roto', 'Faltante (robo)', 'Mal estado'] },
  { id: 'conteo', texto: '📋 Conteo físico', etiqueta: 'Existencia contada', motivos: ['Inventario físico', 'Conteo cíclico', 'Revisión de anaquel'] },
];
const hoyTexto = () => hoyLocal().split('-').reverse().join('/');
const cantUnidad = (n, u) => `${cantidad(n, u)}${!u || u === 'pz' ? ' pz' : ''}`;

function tipoKardex(t) {
  const [txt, cls] = TIPOS_KARDEX[t] || [t, ''];
  return `<span class="badge ${cls}">${esc(txt)}</span>`;
}
function tablaKardex(movs, unidad, { vacio = 'Sin movimientos registrados' } = {}) {
  return tabla([
    { titulo: 'Fecha', valor: (k) => esc(fecha(k.fecha)) },
    { titulo: 'Movimiento', valor: (k) => tipoKardex(k.tipo) },
    { titulo: 'Cantidad', clase: 'num', valor: (k) => `<b class="${k.cantidad > 0 ? 'bo-pos' : k.cantidad < 0 ? 'bo-neg' : ''}">${k.cantidad > 0 ? '+' : ''}${esc(cantidad(k.cantidad, unidad))}</b>` },
    { titulo: 'Existencia', clase: 'num', valor: (k) => esc(k.stock_final === null ? '—' : cantidad(k.stock_final, unidad)) },
    { titulo: 'Costo', clase: 'num', valor: (k) => esc(k.costo === null ? '—' : dinero(k.costo)) },
    { titulo: 'Referencia', valor: (k) => esc(k.referencia || '') },
    { titulo: 'Usuario', valor: (k) => esc(k.usuario || '') },
  ], movs, { vacio });
}
function tarjetaProducto(p) {
  return html`<div class="bo-prod-card">
    <span class="bo-emoji grande">${p.emoji || '📦'}</span>
    <div class="bo-prod-info"><b>${p.nombre}</b><small class="muted">${[p.codigo, p.sku && `SKU ${p.sku}`].filter(Boolean).join(' · ') || 'Sin código'}</small>
      <div class="bo-prod-datos"><span>Existencia: ${crudo(badgeStock(p))}</span><span>Mín. ${cantidad(p.stock_min, p.unidad)}</span>
      <span>Máx. ${cantidad(p.stock_max, p.unidad)}</span><span>Costo ${dinero(p.costo)}</span><span>Precio ${dinero(p.precio)}</span></div></div>
  </div>`.toString();
}

registrarRuta('inventario', {
  titulo: 'Inventario', icono: '🏷️', grupo: 'Catálogo', permiso: 'inventario',
  render: async (cont, params) => {
    const tabs = [
      { id: 'resumen', texto: 'Resumen' }, { id: 'ajustes', texto: 'Ajustes' }, { id: 'kardex', texto: 'Kardex' },
      ...(puede('compras') ? [{ id: 'entrada', texto: 'Entrada de mercancía' }, { id: 'sugerido', texto: 'Pedido sugerido' }] : []),
    ];
    let tab = tabs.some((t) => t.id === params[0]) ? params[0] : 'resumen';
    let productoId = Number(params[1]) || null;
    let proveedores = [];
    const entrada = { proveedor_id: '', factura: '', notas: '', lineas: [], offsetHist: 0 };
    try { proveedores = await api('/proveedores'); } catch { proveedores = []; }

    cont.innerHTML = `${encabezado('Inventario')}<div id="i-tabs"></div><div id="i-panel"></div>`;
    const panel = $('#i-panel', cont);

    const irA = (t, id = null) => {
      tab = t;
      productoId = id;
      fijarHash(`inventario/${t}${id ? `/${id}` : ''}`);
      pintarTabs();
      pintarPanel();
    };
    const pintarTabs = () => {
      $('#i-tabs', cont).innerHTML = String(pestanas(tabs, tab));
      $$('#i-tabs [data-tab]', cont).forEach((b) => b.addEventListener('click', () => irA(b.dataset.tab)));
    };
    const cargarProducto = async (id) => {
      try { return await api(`/productos/${id}`); } catch (e) { error(e); return null; }
    };

    // ------------------------------------------------------------ Resumen
    const pintarResumen = async () => {
      panel.innerHTML = '<div class="vacio">Cargando…</div>';
      const [r, bajos] = await Promise.all([api('/inventario/resumen'), api('/productos', { query: { filtro: 'bajo', limit: 200 } })]);
      if (tab !== 'resumen') return;
      const potencial = r.valor_venta - r.valor_costo;
      panel.innerHTML = html`<div class="kpis">
          <div class="kpi"><div class="etq">Valor a costo</div><div class="val">${dinero(r.valor_costo)}</div><div class="sub">${numeroFmt(r.productos)} productos inventariables</div></div>
          <div class="kpi"><div class="etq">Valor a precio de venta</div><div class="val">${dinero(r.valor_venta)}</div><div class="sub">Utilidad potencial ${dinero(potencial)}</div></div>
          <div class="kpi"><div class="etq">Bajo stock</div><div class="val ${r.bajo ? 'bo-ambar' : ''}">${numeroFmt(r.bajo)}</div><div class="sub">En o por debajo del mínimo</div></div>
          <div class="kpi"><div class="etq">Agotados</div><div class="val ${r.agotados ? 'baja' : ''}">${numeroFmt(r.agotados)}</div><div class="sub">Existencia en cero o negativa</div></div>
        </div>
        <div class="card"><h2>Productos por surtir (${numeroFmt(bajos.total)})</h2><div id="i-bajos"></div></div>`.toString();
      $('#i-bajos', panel).innerHTML = tabla([
        { titulo: 'Producto', valor: (p) => html`${p.emoji || '📦'} <b>${p.nombre}</b><small class="muted bo-bloque">${p.codigo || p.sku || ''}</small>`.toString() },
        { titulo: 'Existencia', clase: 'num', valor: (p) => badgeStock(p) },
        { titulo: 'Mínimo', clase: 'num', valor: (p) => esc(cantidad(p.stock_min, p.unidad)) },
        { titulo: 'Máximo', clase: 'num', valor: (p) => esc(cantidad(p.stock_max, p.unidad)) },
        { titulo: 'Proveedor', valor: (p) => esc(p.proveedor || '—') },
        {
          titulo: '', clase: 'num', valor: (p) => `<div class="bo-acciones"><button type="button" class="btn sm" data-ajustar="${p.id}">Ajustar</button>
            <button type="button" class="btn sm ghost" data-kardex="${p.id}">Kardex</button></div>`,
        },
      ], bajos.productos, { vacio: '¡Todo en orden! Ningún producto está por debajo de su mínimo.' });
    };

    // ------------------------------------------------------------ Ajustes
    let tipoAjuste = 'entrada';
    const pintarAjustes = async () => {
      panel.innerHTML = `<div class="grid-2 bo-ajustes">
        <div class="card"><h2>Ajuste de existencia</h2><div id="a-buscar"></div><div id="a-form"></div></div>
        <div class="card"><h2>Movimientos recientes</h2><div id="a-kardex"><div class="vacio">Elige un producto para ver sus movimientos.</div></div></div></div>`;
      const b = buscadorProducto($('#a-buscar', panel), { alElegir: (p) => { productoId = p.id; fijarHash(`inventario/ajustes/${p.id}`); mostrar(p); } });
      const mostrar = async (p) => {
        const form = $('#a-form', panel);
        if (!form) return;
        const t = TIPOS_AJUSTE.find((x) => x.id === tipoAjuste);
        form.innerHTML = html`${crudo(tarjetaProducto(p))}
          <div class="bo-chips" role="radiogroup" aria-label="Tipo de ajuste">${TIPOS_AJUSTE.map((x) => html`<button type="button" class="chip ${x.id === tipoAjuste ? 'activo' : ''}" data-tipo="${x.id}">${x.texto}</button>`)}</div>
          <form class="form-grid" id="a-f" novalidate>
            <label class="field"><span id="a-etq">${t.etiqueta} (${p.unidad})</span><input id="a-cant" inputmode="decimal" autocomplete="off" required></label>
            <label class="field"><span>Motivo</span><input id="a-motivo" list="a-motivos" maxlength="160" autocomplete="off" placeholder="Ej. ${t.motivos[0]}">
              <datalist id="a-motivos">${t.motivos.map((m) => html`<option value="${m}">`)}</datalist></label>
            <div class="bo-preview completo" id="a-prev"></div>
            <div class="completo"><button class="btn primary" type="submit">Aplicar ajuste</button></div>
          </form>`.toString();
        const inCant = $('#a-cant', form);
        const prev = () => {
          const n = leerNumero(inCant.value);
          const el = $('#a-prev', form);
          if (n === null) { el.textContent = `Existencia actual: ${cantidad(p.stock, p.unidad)}`; return; }
          let nuevo = p.stock;
          if (tipoAjuste === 'conteo') nuevo = n;
          else if (tipoAjuste === 'entrada') nuevo = p.stock + Math.abs(n);
          else nuevo = p.stock - Math.abs(n);
          const dif = r3(nuevo - p.stock);
          el.innerHTML = html`Existencia actual <b>${cantidad(p.stock, p.unidad)}</b> → quedará en <b>${cantidad(nuevo, p.unidad)}</b>
            <span class="${dif >= 0 ? 'bo-pos' : 'bo-neg'}">(${dif > 0 ? '+' : ''}${cantidad(dif, p.unidad)})</span>
            ${dif !== 0 && p.costo ? html` · impacto ${dinero(dif * p.costo)} a costo` : ''}`.toString();
        };
        inCant.addEventListener('input', prev);
        prev();
        $$('[data-tipo]', form).forEach((x) => x.addEventListener('click', () => { tipoAjuste = x.dataset.tipo; mostrar(p); }));
        $('#a-f', form).addEventListener('submit', async (e) => {
          e.preventDefault();
          const n = leerNumero(inCant.value);
          if (n === null || (tipoAjuste !== 'conteo' && n === 0) || (tipoAjuste === 'conteo' && n < 0)) { inCant.classList.add('invalido'); inCant.focus(); return toast('Escribe una cantidad válida', 'error'); }
          const valorCheck = tipoAjuste === 'conteo' ? n : Math.abs(n);
          if (!esGranel(p.unidad) && !Number.isInteger(valorCheck)) { inCant.focus(); return toast('Este producto se maneja en cantidades enteras', 'error'); }
          const motivo = $('#a-motivo', form).value.trim();
          const body = { producto_id: p.id, motivo: motivo || undefined };
          if (tipoAjuste === 'conteo') Object.assign(body, { tipo: 'conteo', nuevo_stock: n });
          else if (tipoAjuste === 'entrada') Object.assign(body, { tipo: 'entrada', cantidad: Math.abs(n) });
          else if (tipoAjuste === 'merma') Object.assign(body, { tipo: 'merma', cantidad: Math.abs(n) });
          else Object.assign(body, { tipo: 'ajuste', cantidad: -Math.abs(n) });
          const btn = $('button[type=submit]', form);
          btn.disabled = true;
          try {
            const nuevo = await api('/inventario/ajuste', { method: 'POST', body });
            toast(`Existencia de ${nuevo.nombre}: ${cantidad(nuevo.stock, nuevo.unidad)}`);
            mostrar(nuevo);
            setTimeout(() => $('#a-cant', panel)?.focus(), 30);
          } catch (err) { error(err); btn.disabled = false; }
        });
        // Movimientos recientes
        const k = $('#a-kardex', panel);
        try {
          const movs = await api(`/productos/${p.id}/kardex`);
          if (k) k.innerHTML = tablaKardex(movs.slice(0, 12), p.unidad) + (movs.length > 12 ? `<p><a href="#/inventario/kardex/${p.id}" data-ver-kardex="${p.id}">Ver kardex completo →</a></p>` : '');
        } catch (err) { if (k) k.innerHTML = `<div class="vacio">${esc(err.message)}</div>`; }
      };
      if (productoId) { const p = await cargarProducto(productoId); if (p && tab === 'ajustes') mostrar(p); } else b.enfocar();
    };

    // ------------------------------------------------------------ Kardex
    const pintarKardex = async () => {
      panel.innerHTML = '<div class="card"><div id="k-buscar"></div><div id="k-cab"></div></div><div id="k-tabla" style="margin-top:16px"></div>';
      const b = buscadorProducto($('#k-buscar', panel), { alElegir: (p) => { productoId = p.id; fijarHash(`inventario/kardex/${p.id}`); mostrar(p); } });
      const mostrar = async (p) => {
        $('#k-cab', panel).innerHTML = `<div style="margin-top:12px">${tarjetaProducto(p)}</div>`;
        const t = $('#k-tabla', panel);
        t.innerHTML = '<div class="vacio">Cargando movimientos…</div>';
        try {
          const movs = await api(`/productos/${p.id}/kardex`);
          t.innerHTML = tablaKardex(movs, p.unidad, { vacio: 'Este producto aún no tiene movimientos.' })
            + (movs.length >= 200 ? '<p class="muted">Se muestran los últimos 200 movimientos.</p>' : '');
        } catch (e) { error(e); t.innerHTML = `<div class="vacio">${esc(e.message)}</div>`; }
      };
      if (productoId) { const p = await cargarProducto(productoId); if (p && tab === 'kardex') mostrar(p); } else {
        $('#k-tabla', panel).innerHTML = '<div class="vacio">Busca un producto para ver su historial de entradas y salidas.</div>';
        b.enfocar();
      }
    };

    // ------------------------------------------------------------ Entrada de mercancía
    const totalEntrada = () => r2(entrada.lineas.reduce((s, l) => s + (leerNumero(l.cantidad) || 0) * (leerNumero(l.costo) || 0), 0));
    const agregarLinea = (p, cant = null) => {
      const ya = entrada.lineas.find((l) => l.p.id === p.id);
      if (ya) {
        ya.cantidad = String(r3((leerNumero(ya.cantidad) || 0) + (cant ?? 1)));
        toast(`${p.nombre}: ${ya.cantidad}`);
      } else {
        entrada.lineas.push({ p, cantidad: cant !== null ? String(cant) : '', costo: String(p.costo ?? ''), precio_nuevo: '' });
      }
      return ya;
    };
    const pintarEntrada = async () => {
      panel.innerHTML = html`<div class="card">
          <h2>Entrada de mercancía</h2>
          <div class="form-grid bo-form-3">
            <label class="field"><span>Proveedor</span><select id="e-prov"><option value="">Sin proveedor</option>
              ${proveedores.map((x) => html`<option value="${x.id}" ${String(x.id) === String(entrada.proveedor_id) ? crudo('selected') : ''}>${x.nombre}</option>`)}</select></label>
            <label class="field"><span>Factura o remisión</span><input id="e-fact" maxlength="60" value="${entrada.factura}" placeholder="Ej. A-10234" autocomplete="off"></label>
            <label class="field"><span>Notas</span><input id="e-notas" maxlength="300" value="${entrada.notas}" autocomplete="off" placeholder="Opcional"></label>
          </div>
          <div id="e-buscar" class="bo-buscar-entrada"></div>
          <p class="muted bo-ayuda">Escanea o escribe el producto y presiona <kbd>Enter</kbd> para agregarlo. Si ya está en la lista, suma uno.
            El costo del producto se actualiza con promedio ponderado.</p>
          <div id="e-lineas"></div>
          <div class="bo-total-entrada"><span>Total de la entrada</span><b id="e-total">${dinero(totalEntrada())}</b>
            <button type="button" class="btn ghost" id="e-vaciar">Vaciar</button>
            <button type="button" class="btn success lg" id="e-guardar">Registrar entrada</button></div>
        </div>
        <div class="card"><h2>Historial de entradas</h2><div id="e-hist"><div class="vacio">Cargando…</div></div><div id="e-pag"></div></div>`.toString();
      $('#e-prov', panel).addEventListener('change', (e) => { entrada.proveedor_id = e.target.value; });
      $('#e-fact', panel).addEventListener('input', (e) => { entrada.factura = e.target.value; });
      $('#e-notas', panel).addEventListener('input', (e) => { entrada.notas = e.target.value; });
      const buscador = buscadorProducto($('#e-buscar', panel), {
        placeholder: 'Escanea o busca un producto para agregarlo…',
        alElegir: (p) => {
          const ya = agregarLinea(p);
          pintarLineas();
          if (!ya) setTimeout(() => $(`[data-l="${p.id}"][data-campo="cantidad"]`, panel)?.focus(), 20);
          else buscador.enfocar();
        },
      });
      $('#e-vaciar', panel).addEventListener('click', async () => {
        if (!entrada.lineas.length) return;
        if (await confirmar('¿Quitar todos los productos de la entrada?', { textoOk: 'Vaciar', peligro: true })) { entrada.lineas = []; pintarLineas(); }
      });
      $('#e-guardar', panel).addEventListener('click', guardarEntrada);
      pintarLineas();
      buscador.enfocar();
      cargarHistorial();
    };
    const pintarLineas = () => {
      const cont2 = $('#e-lineas', panel);
      if (!cont2) return;
      if (!entrada.lineas.length) {
        cont2.innerHTML = '<div class="vacio">Aún no agregas productos a esta entrada.</div>';
      } else {
        cont2.innerHTML = html`<div class="tabla-cont"><table class="tabla bo-tabla-entrada"><thead><tr>
          <th>Producto</th><th class="num">Cantidad</th><th class="num">Costo unitario</th><th class="num">Precio nuevo</th><th class="num">Importe</th><th></th></tr></thead><tbody>
          ${entrada.lineas.map((l) => html`<tr>
            <td><b>${l.p.emoji || '📦'} ${l.p.nombre}</b><small class="muted bo-bloque">Exist. ${cantidad(l.p.stock, l.p.unidad)} · costo actual ${dinero(l.p.costo)} · precio ${dinero(l.p.precio)}</small></td>
            <td class="num"><input class="bo-in-num" inputmode="decimal" data-l="${l.p.id}" data-campo="cantidad" value="${l.cantidad}" placeholder="0" aria-label="Cantidad"> <small class="muted">${l.p.unidad}</small></td>
            <td class="num"><input class="bo-in-num" inputmode="decimal" data-l="${l.p.id}" data-campo="costo" value="${l.costo}" placeholder="0.00" aria-label="Costo unitario"></td>
            <td class="num"><input class="bo-in-num" inputmode="decimal" data-l="${l.p.id}" data-campo="precio_nuevo" value="${l.precio_nuevo}" placeholder="${Number(l.p.precio).toFixed(2)}" aria-label="Precio nuevo">
              <small class="muted bo-bloque" data-margen="${l.p.id}"></small></td>
            <td class="num"><b data-imp="${l.p.id}"></b></td>
            <td class="num"><button type="button" class="btn sm ghost" data-quitar="${l.p.id}" aria-label="Quitar">✕</button></td></tr>`)}
          </tbody></table></div>`.toString();
        entrada.lineas.forEach(actualizarLinea);
      }
      $('#e-total', panel).textContent = dinero(totalEntrada());
    };
    const actualizarLinea = (l) => {
      const imp = $(`[data-imp="${l.p.id}"]`, panel);
      if (imp) imp.textContent = dinero((leerNumero(l.cantidad) || 0) * (leerNumero(l.costo) || 0));
      const m = $(`[data-margen="${l.p.id}"]`, panel);
      if (m) {
        const precio = leerNumero(l.precio_nuevo) ?? l.p.precio;
        const costo = leerNumero(l.costo) ?? l.p.costo;
        m.textContent = precio ? `Margen ${(((precio - costo) / precio) * 100).toFixed(1)} %` : '';
        m.classList.toggle('bo-neg', precio > 0 && costo > precio);
      }
    };
    panel.addEventListener('input', (e) => {
      const inp = e.target.closest('[data-l][data-campo]');
      if (!inp || tab !== 'entrada') return;
      const l = entrada.lineas.find((x) => x.p.id === Number(inp.dataset.l));
      if (!l) return;
      l[inp.dataset.campo] = inp.value;
      inp.classList.remove('invalido');
      actualizarLinea(l);
      $('#e-total', panel).textContent = dinero(totalEntrada());
    });
    panel.addEventListener('keydown', (e) => {
      // Enter en una línea regresa al buscador para seguir capturando.
      if (e.key === 'Enter' && e.target.closest('[data-l][data-campo]') && tab === 'entrada') {
        e.preventDefault();
        $('#e-buscar input', panel)?.focus();
      }
    });
    const guardarEntrada = async () => {
      if (!entrada.lineas.length) return toast('Agrega al menos un producto', 'error');
      for (const l of entrada.lineas) {
        const c = leerNumero(l.cantidad);
        const campo = (n) => $(`[data-l="${l.p.id}"][data-campo="${n}"]`, panel);
        if (!c || c <= 0) { campo('cantidad')?.classList.add('invalido'); campo('cantidad')?.focus(); return toast(`Falta la cantidad de ${l.p.nombre}`, 'error'); }
        if (!esGranel(l.p.unidad) && !Number.isInteger(c)) { campo('cantidad')?.focus(); return toast(`${l.p.nombre} se maneja en cantidades enteras`, 'error'); }
        if (l.costo !== '' && leerNumero(l.costo) === null) { campo('costo')?.focus(); return toast(`Costo inválido en ${l.p.nombre}`, 'error'); }
        if (l.precio_nuevo !== '' && leerNumero(l.precio_nuevo) === null) { campo('precio_nuevo')?.focus(); return toast(`Precio inválido en ${l.p.nombre}`, 'error'); }
      }
      const total = totalEntrada();
      const prov = proveedores.find((x) => String(x.id) === String(entrada.proveedor_id));
      if (!(await confirmar(`Se registrará la entrada de ${entrada.lineas.length} productos${prov ? ` de ${prov.nombre}` : ''} por ${dinero(total)}. Las existencias y costos se actualizarán.`, { textoOk: 'Registrar entrada' }))) return;
      const btn = $('#e-guardar', panel);
      if (btn) btn.disabled = true;
      try {
        const r = await api('/compras', {
          method: 'POST',
          body: {
            proveedor_id: entrada.proveedor_id ? Number(entrada.proveedor_id) : null,
            factura: entrada.factura.trim() || null, notas: entrada.notas.trim() || null,
            items: entrada.lineas.map((l) => ({
              producto_id: l.p.id, cantidad: leerNumero(l.cantidad),
              costo: leerNumero(l.costo) ?? undefined, precio_nuevo: leerNumero(l.precio_nuevo) ?? undefined,
            })),
          },
        });
        toast(`Entrada registrada: ${r.productos} productos por ${dinero(r.total)}`);
        Object.assign(entrada, { proveedor_id: '', factura: '', notas: '', lineas: [], offsetHist: 0 });
        if (tab === 'entrada') pintarEntrada();
      } catch (e) { error(e); if (btn) btn.disabled = false; }
    };
    let compras = [];
    const cargarHistorial = async () => {
      const h = $('#e-hist', panel);
      if (!h) return;
      const limit = 15;
      try {
        compras = await api('/compras', { query: { limit, offset: entrada.offsetHist } });
        if (!$('#e-hist', panel)) return;
        h.innerHTML = tabla([
          { titulo: 'Fecha', valor: (c) => esc(fecha(c.fecha)) },
          { titulo: 'Proveedor', valor: (c) => esc(c.proveedor || 'Sin proveedor') },
          { titulo: 'Factura', valor: (c) => esc(c.factura || '—') },
          { titulo: 'Productos', clase: 'num', valor: (c) => esc(c.detalle.length) },
          { titulo: 'Total', clase: 'num', valor: (c) => `<b>${esc(dinero(c.total))}</b>` },
          { titulo: 'Registró', valor: (c) => esc(c.usuario) },
        ], compras, { vacio: 'Aún no hay entradas registradas.', clic: true });
        paginacion($('#e-pag', panel), { offset: entrada.offsetHist, limit, n: compras.length }, (o) => { entrada.offsetHist = o; cargarHistorial(); });
      } catch (e) { error(e); h.innerHTML = `<div class="vacio">${esc(e.message)}</div>`; }
    };
    const detalleCompra = (c) => modal({
      titulo: `Entrada del ${fecha(c.fecha)}`, ancho: 720,
      cuerpo: html`<p class="muted">Proveedor: <b>${c.proveedor || 'Sin proveedor'}</b> · Factura: <b>${c.factura || '—'}</b> · Registró: ${c.usuario}</p>
        ${c.notas ? html`<p>${c.notas}</p>` : ''}`.toString() + tabla([
        { titulo: 'Producto', valor: (d) => esc(d.nombre) },
        { titulo: 'Cantidad', clase: 'num', valor: (d) => esc(numeroFmt(d.cantidad, Number.isInteger(d.cantidad) ? 0 : 3)) },
        { titulo: 'Costo', clase: 'num', valor: (d) => esc(dinero(d.costo)) },
        { titulo: 'Precio nuevo', clase: 'num', valor: (d) => esc(d.precio_nuevo === null || d.precio_nuevo === undefined ? '—' : dinero(d.precio_nuevo)) },
        { titulo: 'Importe', clase: 'num', valor: (d) => esc(dinero(d.cantidad * d.costo)) },
      ], c.detalle) + html`<p class="bo-total-modal">Total: <b>${dinero(c.total)}</b></p>`.toString(),
      acciones: [{ texto: 'Cerrar', clase: 'primary' }],
    });

    // ------------------------------------------------------------ Pedido sugerido
    let grupos = [];
    const textoPedido = (g) => {
      const lineas = g.items.filter((i) => i.pedir > 0).map((i) => `• ${cantUnidad(i.pedir, i.unidad)} — ${i.nombre}${i.codigo ? ` (${i.codigo})` : ''}`);
      return [`*Pedido — ${estado.tienda.tienda_nombre || 'Tienda'}*`, `Proveedor: ${g.nombre}`, `Fecha: ${hoyTexto()}`, '', ...lineas, '',
        `Total: ${lineas.length} productos`, '¡Gracias!'].join('\n');
    };
    const docPedido = (lista) => `<div class="doc"><h1>Pedido sugerido</h1><p class="doc-sub">${esc(estado.tienda.tienda_nombre || '')} · ${esc(hoyTexto())}</p>
      ${lista.map((g) => {
        const items = g.items.filter((i) => i.pedir > 0);
        if (!items.length) return '';
        return `<h2>${esc(g.nombre)}${g.telefono ? ` · Tel. ${esc(g.telefono)}` : ''}</h2><table class="doc-tabla"><thead><tr><th>Producto</th><th>Código</th>
          <th class="num">Existencia</th><th class="num">Pedir</th><th class="num">Costo est.</th><th>Recibido</th></tr></thead><tbody>
          ${items.map((i) => `<tr><td>${esc(i.nombre)}</td><td>${esc(i.codigo || '')}</td><td class="num">${esc(cantidad(i.stock, i.unidad))}</td>
            <td class="num"><b>${esc(cantUnidad(i.pedir, i.unidad))}</b></td><td class="num">${esc(dinero(i.pedir * i.costo))}</td><td class="doc-linea"></td></tr>`).join('')}
          </tbody><tfoot><tr><td colspan="4">Total estimado</td><td class="num"><b>${esc(dinero(items.reduce((s, i) => s + i.pedir * i.costo, 0)))}</b></td><td></td></tr></tfoot></table>`;
      }).join('')}</div>`;
    const pintarSugerido = async () => {
      panel.innerHTML = '<div class="vacio">Calculando pedido sugerido…</div>';
      const filas = await api('/inventario/sugerido');
      if (tab !== 'sugerido') return;
      const mapa = new Map();
      for (const f of filas) {
        const clave = f.proveedor_id || 0;
        if (!mapa.has(clave)) {
          const prov = proveedores.find((x) => x.id === f.proveedor_id);
          mapa.set(clave, { id: f.proveedor_id, nombre: f.proveedor || 'Sin proveedor asignado', telefono: prov?.telefono || '', items: [] });
        }
        mapa.get(clave).items.push({ ...f, pedir: f.sugerido });
      }
      grupos = [...mapa.values()].sort((a, b) => (a.id ? 0 : 1) - (b.id ? 0 : 1) || a.nombre.localeCompare(b.nombre, 'es'));
      if (!grupos.length) {
        panel.innerHTML = '<div class="vacio">No hay nada que pedir: todos los productos están por encima de su mínimo. 🎉</div>';
        return;
      }
      panel.innerHTML = html`<div class="toolbar"><span class="muted">Productos en o por debajo del mínimo. La cantidad sugerida completa hasta el máximo
        (o el doble del mínimo, o lo vendido en 30 días). Puedes ajustarla antes de enviar.</span><span class="espacio"></span>
        <button type="button" class="btn" id="s-imprimir">🖨️ Imprimir todo</button></div>
        ${grupos.map((g, gi) => html`<div class="card bo-grupo">
          <div class="bo-grupo-cab"><h2>🚚 ${g.nombre}${g.telefono ? html` <small class="muted">· ${g.telefono}</small>` : ''}</h2>
            <div class="bo-acciones">
              <button type="button" class="btn sm" data-g-copiar="${gi}">📋 Copiar para WhatsApp</button>
              ${g.telefono && g.telefono.replace(/\D/gu, '').length >= 10 ? html`<button type="button" class="btn sm" data-g-wa="${gi}">💬 Abrir WhatsApp</button>` : ''}
              <button type="button" class="btn sm" data-g-imprimir="${gi}">🖨️ Imprimir</button>
              <button type="button" class="btn sm primary" data-g-entrada="${gi}">Recibir mercancía</button>
            </div></div>
          <div class="tabla-cont"><table class="tabla"><thead><tr><th>Producto</th><th class="num">Existencia</th><th class="num">Mín.</th><th class="num">Máx.</th>
            <th class="num">Vendido 30 días</th><th class="num">Pedir</th><th class="num">Costo est.</th></tr></thead><tbody>
            ${g.items.map((i, ii) => html`<tr><td><b>${i.nombre}</b><small class="muted bo-bloque">${i.codigo || ''}</small></td>
              <td class="num">${crudo(badgeStock({ ...i, inventariable: 1 }))}</td><td class="num">${cantidad(i.stock_min, i.unidad)}</td>
              <td class="num">${cantidad(i.stock_max, i.unidad)}</td><td class="num">${cantidad(i.vendido_30d, i.unidad)}</td>
              <td class="num"><input class="bo-in-num" inputmode="decimal" data-s="${gi}:${ii}" value="${i.pedir}" aria-label="Cantidad a pedir"> <small class="muted">${i.unidad}</small></td>
              <td class="num" data-s-costo="${gi}:${ii}">${dinero(i.pedir * i.costo)}</td></tr>`)}
          </tbody><tfoot><tr><td colspan="6" class="num">Total estimado</td><td class="num"><b data-g-total="${gi}"></b></td></tr></tfoot></table></div></div>`)}`.toString();
      const totales = () => grupos.forEach((g, gi) => {
        const t = $(`[data-g-total="${gi}"]`, panel);
        if (t) t.textContent = dinero(g.items.reduce((s, i) => s + i.pedir * i.costo, 0));
      });
      totales();
      $$('[data-s]', panel).forEach((inp) => inp.addEventListener('input', () => {
        const [gi, ii] = inp.dataset.s.split(':').map(Number);
        const it = grupos[gi].items[ii];
        it.pedir = Math.max(leerNumero(inp.value) || 0, 0);
        $(`[data-s-costo="${gi}:${ii}"]`, panel).textContent = dinero(it.pedir * it.costo);
        totales();
      }));
      $('#s-imprimir', panel).addEventListener('click', () => imprimirHtml(docPedido(grupos), { ancho: 'carta', titulo: 'Pedido sugerido' }));
      $$('[data-g-copiar]', panel).forEach((b) => b.addEventListener('click', () => copiarTexto(textoPedido(grupos[Number(b.dataset.gCopiar)]))));
      $$('[data-g-imprimir]', panel).forEach((b) => b.addEventListener('click', () => {
        const g = grupos[Number(b.dataset.gImprimir)];
        imprimirHtml(docPedido([g]), { ancho: 'carta', titulo: `Pedido ${g.nombre}` });
      }));
      $$('[data-g-wa]', panel).forEach((b) => b.addEventListener('click', () => {
        const g = grupos[Number(b.dataset.gWa)];
        const tel = g.telefono.replace(/\D/gu, '').slice(-10);
        window.open(`https://wa.me/52${tel}?text=${encodeURIComponent(textoPedido(g))}`, '_blank', 'noopener');
      }));
      $$('[data-g-entrada]', panel).forEach((b) => b.addEventListener('click', async () => {
        const g = grupos[Number(b.dataset.gEntrada)];
        if (entrada.lineas.length && !(await confirmar('Ya tienes productos en la entrada de mercancía. ¿Agregar estos también?', { textoOk: 'Agregar' }))) return;
        const ids = g.items.filter((i) => i.pedir > 0).map((i) => i.id);
        const prods = await Promise.all(ids.map((id) => cargarProducto(id)));
        prods.forEach((p) => { if (p) agregarLinea(p, g.items.find((i) => i.id === p.id).pedir); });
        if (g.id) entrada.proveedor_id = String(g.id);
        irA('entrada');
      }));
    };

    // Delegación de clics comunes del panel
    panel.addEventListener('click', (e) => {
      const aj = e.target.closest('[data-ajustar]');
      if (aj) return irA('ajustes', Number(aj.dataset.ajustar));
      const kx = e.target.closest('[data-kardex], [data-ver-kardex]');
      if (kx) { e.preventDefault(); return irA('kardex', Number(kx.dataset.kardex || kx.dataset.verKardex)); }
      const tr = e.target.closest('#e-hist tr[data-fila]');
      if (tr && tab === 'entrada') detalleCompra(compras[Number(tr.dataset.fila)]);
    });

    const pintarPanel = async () => {
      try {
        if (tab === 'resumen') await pintarResumen();
        else if (tab === 'ajustes') await pintarAjustes();
        else if (tab === 'kardex') await pintarKardex();
        else if (tab === 'entrada') await pintarEntrada();
        else if (tab === 'sugerido') await pintarSugerido();
      } catch (e) {
        error(e);
        panel.innerHTML = `<div class="vacio">No se pudo cargar: ${esc(e.message)}</div>`;
      }
    };
    pintarTabs();
    await pintarPanel();
  },
});
