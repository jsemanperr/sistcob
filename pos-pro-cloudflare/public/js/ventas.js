// Historial de ventas: búsqueda, detalle, reimpresión, cancelación y devoluciones.
import {
  estado, api, $, $$, esc, dinero, cantidad, fecha, hoyLocal, r3, esGranel, toast, error, modal, formulario, registrarRuta, encabezado,
  tabla, puede, conAutorizacion, debounce,
} from './core.js';
import { imprimirTicket, compartirWhatsApp, nombreMetodo } from './ticket.js';

const ESTADOS = { pagada: ['Pagada', 'verde'], cancelada: ['Cancelada', 'rojo'], devolucion_parcial: ['Devolución parcial', 'ambar'], devuelta: ['Devuelta', 'rojo'] };
const badgeEstado = (e) => `<span class="badge ${ESTADOS[e]?.[1] || ''}">${esc(ESTADOS[e]?.[0] || e)}</span>`;

export async function abrirVenta(id, alCambiar) {
  let v;
  try { v = await api(`/ventas/${id}`); } catch (e) { return error(e); }
  const acciones = [
    { texto: '🖨 Reimprimir', clase: '', accion: () => imprimirTicket(v, { copia: true }) },
    { texto: '💬 WhatsApp', clase: '', accion: async () => {
      const d = await formulario({ titulo: 'Enviar por WhatsApp', textoOk: 'Abrir WhatsApp', ancho: 400,
        campos: [{ nombre: 'tel', etiqueta: 'Celular (10 dígitos)', tipo: 'tel', valor: v.cliente_telefono || '', requerido: true, autofocus: true, ancho: 'completo' }] });
      if (d) compartirWhatsApp(v, d.tel);
    } },
  ];
  if (v.estado === 'pagada' || v.estado === 'devolucion_parcial') {
    acciones.push({ texto: '↩ Devolución', clase: '', accion: async (cerrar) => { if (await devolver(v)) { cerrar(); alCambiar?.(); abrirVenta(id, alCambiar); } } });
  }
  if (v.estado === 'pagada') {
    acciones.push({ texto: '✖ Cancelar venta', clase: 'danger', accion: async (cerrar) => { if (await cancelar(v)) { cerrar(); alCambiar?.(); abrirVenta(id, alCambiar); } } });
  }
  await modal({
    titulo: `Venta ${v.folio}`, ancho: 820, acciones,
    cuerpo: `<div class="detalle-venta">
      <div class="meta">${badgeEstado(v.estado)} <span>${esc(fecha(v.fecha))}</span> <span>Cajero: <b>${esc(v.cajero)}</b></span>
        ${v.caja ? `<span>${esc(v.caja)}</span>` : ''} ${v.cliente ? `<span>Cliente: <b>${esc(v.cliente)}</b></span>` : ''} ${v.offline ? '<span class="badge ambar">Registrada sin conexión</span>' : ''}</div>
      ${v.estado === 'cancelada' ? `<p class="badge rojo">Motivo: ${esc(v.motivo_cancelacion || '')}</p>` : ''}
      ${tabla([
        { titulo: 'Producto', valor: (i) => `${esc(i.nombre)}<br><small class="muted">${esc(i.codigo || '')}${i.promocion ? ` · ${esc(i.promocion)}` : ''}</small>` },
        { titulo: 'Cant.', clase: 'num', valor: (i) => esc(cantidad(i.cantidad, i.unidad)) + (i.devuelto > 0 ? `<br><small class="rojo-t">dev. ${esc(cantidad(i.devuelto, i.unidad))}</small>` : '') },
        { titulo: 'Precio', clase: 'num', valor: (i) => esc(dinero(i.precio)) },
        { titulo: 'Desc.', clase: 'num', valor: (i) => (i.descuento ? `-${esc(dinero(i.descuento))}` : '—') },
        { titulo: 'Importe', clase: 'num', valor: (i) => `<b>${esc(dinero(i.total))}</b>` },
        ...(puede('reportes') && v.items[0]?.costo !== undefined ? [{ titulo: 'Utilidad', clase: 'num', valor: (i) => esc(dinero(i.total - i.costo * i.cantidad)) }] : []),
      ], v.items)}
      <div class="grid-2" style="margin-top:14px">
        <div class="card"><h2>Pagos</h2>${v.pagos.map((p) => `<div class="fila-cobro"><span>${esc(nombreMetodo(p.metodo))}${p.referencia ? ` · ${esc(p.referencia)}` : ''}</span><b>${esc(dinero(p.monto))}</b></div>`).join('')}
          ${v.cambio > 0 ? `<div class="fila-cobro muted"><span>Recibido ${esc(dinero(v.pagado))} · cambio</span><b>${esc(dinero(v.cambio))}</b></div>` : ''}</div>
        <div class="card"><h2>Totales</h2>
          <div class="fila-cobro"><span>Subtotal</span><b>${esc(dinero(v.subtotal))}</b></div>
          <div class="fila-cobro"><span>Descuentos</span><b>-${esc(dinero(v.descuento))}</b></div>
          <div class="fila-cobro"><span>IVA incluido</span><b>${esc(dinero(v.impuestos))}</b></div>
          <div class="fila-cobro total"><span>Total</span><b>${esc(dinero(v.total))}</b></div>
          ${v.puntos_ganados ? `<div class="fila-cobro muted"><span>Puntos ganados</span><b>${esc(String(v.puntos_ganados))}</b></div>` : ''}</div>
      </div>
      ${v.devoluciones.length ? `<div class="card" style="margin-top:14px"><h2>Devoluciones</h2>${tabla([
        { titulo: 'Fecha', valor: (d) => esc(fecha(d.fecha)) }, { titulo: 'Usuario', campo: 'usuario' }, { titulo: 'Motivo', campo: 'motivo' },
        { titulo: 'Reembolso', valor: (d) => esc(nombreMetodo(d.metodo)) }, { titulo: 'Total', clase: 'num', valor: (d) => esc(dinero(d.total)) },
        { titulo: 'Artículos', valor: (d) => esc(d.detalle.map((x) => `${x.nombre} ×${x.cantidad}`).join(', ')) }], v.devoluciones)}</div>` : ''}
    </div>`,
  });
}

async function cancelar(v) {
  const d = await formulario({
    titulo: `Cancelar venta ${v.folio}`, textoOk: 'Cancelar venta', ancho: 460,
    campos: [{ nombre: 'motivo', etiqueta: 'Motivo de la cancelación', requerido: true, autofocus: true, ancho: 'completo', placeholder: 'Ej. Error de captura, cliente se arrepintió' }],
    extra: `<p class="muted">Se regresa el inventario y se anula el ticket de ${esc(dinero(v.total))}. ${v.pagos.some((p) => p.metodo === 'efectivo') ? 'Devuelve el efectivo al cliente.' : ''}</p>`,
  });
  if (!d) return false;
  try {
    const r = await conAutorizacion((auth) => api(`/ventas/${v.id}/cancelar`, { method: 'POST', body: { motivo: d.motivo, autorizacion: auth || undefined } }), 'Cancelar venta', 'cancelar');
    if (r) { toast(`Venta ${v.folio} cancelada`); return true; }
  } catch (e) { error(e); }
  return false;
}

async function devolver(v) {
  const pendientes = v.items.filter((i) => r3(i.cantidad - i.devuelto) > 0);
  const r = await modal({
    titulo: `↩ Devolución · venta ${v.folio}`, ancho: 700,
    cuerpo: `<p class="muted">Indica cuánto regresa el cliente de cada artículo.</p>
      <table class="tabla"><thead><tr><th>Producto</th><th class="num">Vendido</th><th class="num">A devolver</th><th class="num">Reembolso</th></tr></thead><tbody>
      ${pendientes.map((i) => `<tr><td>${esc(i.nombre)}</td><td class="num">${esc(cantidad(i.cantidad - i.devuelto, i.unidad))}</td>
        <td class="num"><input class="dev-cant" data-id="${i.id}" data-max="${r3(i.cantidad - i.devuelto)}" data-unit="${esc(i.unidad)}" data-pu="${i.total / i.cantidad}" inputmode="decimal" style="width:110px;text-align:right" placeholder="0"></td>
        <td class="num" data-monto="${i.id}">$0.00</td></tr>`).join('')}</tbody></table>
      <div class="toolbar" style="margin-top:10px"><button type="button" class="btn sm" id="todo">Devolver todo</button><span class="espacio"></span><b>Total a reembolsar: <span id="dev-total">$0.00</span></b></div>
      <div class="form-grid">
        <label class="field"><span>Reembolso en</span><select id="dev-metodo">
          <option value="efectivo">Efectivo (sale de ${esc(estado.caja)})</option><option value="tarjeta">Tarjeta (reverso)</option>
          <option value="transferencia">Transferencia</option><option value="vales">Vale de la tienda</option>
          ${v.cliente_id ? '<option value="credito">Abonar a su crédito</option>' : ''}</select></label>
        <label class="field"><span>Motivo</span><input id="dev-motivo" placeholder="Ej. Producto dañado" maxlength="200"></label>
        <label class="check completo"><input type="checkbox" id="dev-inv" checked> Regresar los artículos al inventario (desmarca si es merma)</label>
      </div>`,
    acciones: [{ texto: 'Cancelar', clase: 'ghost' }, {
      texto: 'Registrar devolución', clase: 'primary', accion: async (cerrar, raiz) => {
        const items = $$('.dev-cant', raiz).map((i) => ({ item_id: Number(i.dataset.id), cantidad: Number(i.value.replace(',', '.')) || 0 })).filter((i) => i.cantidad > 0);
        if (!items.length) return toast('Indica qué se devuelve', 'error');
        const motivo = $('#dev-motivo', raiz).value.trim();
        if (!motivo) return toast('Escribe el motivo', 'error');
        const body = { items, motivo, metodo: $('#dev-metodo', raiz).value, regresar_inventario: $('#dev-inv', raiz).checked, caja: estado.caja };
        const res = await conAutorizacion((auth) => api(`/ventas/${v.id}/devolucion`, { method: 'POST', body: { ...body, autorizacion: auth || undefined } }), 'Devolución', 'devoluciones');
        if (res) { toast(`Devolución registrada: ${dinero(res.total)}`); cerrar(true); }
      },
    }],
    alAbrir: (raiz) => {
      const recalcular = () => {
        let t = 0;
        $$('.dev-cant', raiz).forEach((i) => {
          let c = Number(i.value.replace(',', '.')) || 0;
          const max = Number(i.dataset.max);
          if (c > max) { c = max; i.value = String(max); }
          if (!esGranel(i.dataset.unit) && !Number.isInteger(c)) { c = Math.floor(c); i.value = String(c); }
          const m = Math.round(c * Number(i.dataset.pu) * 100) / 100;
          t += m;
          $(`[data-monto="${i.dataset.id}"]`, raiz).textContent = dinero(m);
        });
        $('#dev-total', raiz).textContent = dinero(t);
      };
      $$('.dev-cant', raiz).forEach((i) => i.addEventListener('input', recalcular));
      $('#todo', raiz).addEventListener('click', () => { $$('.dev-cant', raiz).forEach((i) => { i.value = i.dataset.max; }); recalcular(); });
    },
  });
  return r === true;
}

async function render(cont, params) {
  const filtros = { desde: hoyLocal(), hasta: hoyLocal(), q: '', estado: '', cajero: '', offset: 0 };
  let usuarios = [];
  if (puede('usuarios')) usuarios = await api('/usuarios').catch(() => []);
  cont.innerHTML = `${encabezado('Ventas', '')}
    <div class="toolbar">
      <input type="search" id="q" class="buscar" placeholder="Folio o cliente">
      <input type="date" id="desde" value="${filtros.desde}"> <span class="muted">a</span> <input type="date" id="hasta" value="${filtros.hasta}">
      <select id="estado"><option value="">Todos los estados</option>${Object.entries(ESTADOS).map(([k, [n]]) => `<option value="${k}">${esc(n)}</option>`).join('')}</select>
      ${usuarios.length ? `<select id="cajero"><option value="">Todos los cajeros</option>${usuarios.map((u) => `<option value="${u.id}">${esc(u.nombre)}</option>`).join('')}</select>` : ''}
      <span class="espacio"></span><b id="resumen"></b>
    </div><div id="lista"></div><div class="paginacion" id="pag"></div>`;
  const cargar = async () => {
    try {
      const r = await api('/ventas', { query: { ...filtros, limit: 50 } });
      $('#resumen', cont).textContent = `${r.total} ventas · ${dinero(r.importe)}`;
      $('#lista', cont).innerHTML = tabla([
        { titulo: 'Folio', valor: (v) => `<b>${esc(v.folio)}</b>` }, { titulo: 'Fecha', valor: (v) => esc(fecha(v.fecha)) },
        { titulo: 'Cajero', campo: 'cajero' }, { titulo: 'Cliente', valor: (v) => esc(v.cliente || '—') },
        { titulo: 'Pago', valor: (v) => esc((v.metodos || '').split(',').map(nombreMetodo).join(', ')) },
        { titulo: 'Art.', clase: 'num', valor: (v) => esc(String(v.articulos)) }, { titulo: 'Estado', valor: (v) => badgeEstado(v.estado) },
        { titulo: 'Total', clase: 'num', valor: (v) => `<b>${esc(dinero(v.total))}</b>` },
      ], r.ventas, { vacio: 'No hay ventas en este periodo', clic: true });
      $$('#lista tr[data-fila]', cont).forEach((tr) => tr.addEventListener('click', () => abrirVenta(r.ventas[Number(tr.dataset.fila)].id, cargar)));
      const pag = $('#pag', cont);
      pag.innerHTML = r.total > 50 ? `<button class="btn sm" id="ant" ${filtros.offset ? '' : 'disabled'}>‹ Anterior</button>
        <span>${filtros.offset + 1}–${Math.min(filtros.offset + 50, r.total)} de ${r.total}</span>
        <button class="btn sm" id="sig" ${filtros.offset + 50 < r.total ? '' : 'disabled'}>Siguiente ›</button>` : '';
      $('#ant', pag)?.addEventListener('click', () => { filtros.offset = Math.max(filtros.offset - 50, 0); cargar(); });
      $('#sig', pag)?.addEventListener('click', () => { filtros.offset += 50; cargar(); });
    } catch (e) { error(e); }
  };
  const cambio = () => {
    filtros.q = $('#q', cont).value.trim(); filtros.desde = $('#desde', cont).value; filtros.hasta = $('#hasta', cont).value;
    filtros.estado = $('#estado', cont).value; filtros.cajero = $('#cajero', cont)?.value || ''; filtros.offset = 0;
    if (/^\d{1,9}$/u.test(filtros.q)) { filtros.desde = '2000-01-01'; filtros.hasta = hoyLocal(); }
    cargar();
  };
  $('#q', cont).addEventListener('input', debounce(cambio, 300));
  ['#desde', '#hasta', '#estado', '#cajero'].forEach((s) => $(s, cont)?.addEventListener('change', cambio));
  await cargar();
  if (params[0] && /^\d+$/u.test(params[0])) abrirVenta(Number(params[0]), cargar);
}

registrarRuta('ventas', { titulo: 'Ventas', icono: '🧾', grupo: 'Operación', permiso: 'vender', render });
