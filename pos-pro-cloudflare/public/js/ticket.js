// Generación de tickets (impresora térmica 58/80 mm) y corte de caja.
import { esc, dinero, cantidad, fecha, imprimirHtml, estado, r2 } from './core.js';

const METODO = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', transferencia: 'Transferencia', vales: 'Vales', credito: 'Crédito tienda', puntos: 'Puntos' };
export const nombreMetodo = (m) => METODO[m] || m;

import { svgQr } from './qr.js';

export function urlTicket(venta) {
  return `${location.origin}/t/${venta.uid}`;
}

export function ticketHtml(v, tienda = estado.tienda, { copia = false, titulo = '', nota = '' } = {}) {
  const t = tienda || {};
  const ivas = {};
  for (const i of v.items) {
    if (i.iva > 0) {
      const k = `${Math.round(i.iva * 100)}%`;
      ivas[k] = r2((ivas[k] || 0) + i.total - i.total / (1 + i.iva));
    }
  }
  const lineas = v.items.map((i) => `<tr><td colspan="3" class="nom">${esc(i.nombre)}</td></tr>
    <tr><td>${esc(cantidad(i.cantidad, i.unidad))} × ${esc(dinero(i.precio))}</td><td></td><td class="d">${esc(dinero(i.cantidad * i.precio))}</td></tr>
    ${i.descuento > 0 ? `<tr class="desc"><td colspan="2">  ${esc(i.promocion || 'Descuento')}</td><td class="d">-${esc(dinero(i.descuento))}</td></tr>` : ''}
    ${i.devuelto > 0 ? `<tr class="desc"><td colspan="3">  Devuelto: ${esc(cantidad(i.devuelto, i.unidad))}</td></tr>` : ''}`).join('');
  return `<div class="ticket">
    <div class="c b g">${esc(t.tienda_nombre || '')}</div>
    ${t.tienda_direccion ? `<div class="c">${esc(t.tienda_direccion)}</div>` : ''}
    ${t.tienda_rfc ? `<div class="c">RFC: ${esc(t.tienda_rfc)}</div>` : ''}
    ${t.tienda_telefono ? `<div class="c">Tel. ${esc(t.tienda_telefono)}</div>` : ''}
    ${copia ? '<div class="c b">*** COPIA ***</div>' : ''}
    ${titulo ? `<div class="c b g">${esc(titulo)}</div>` : ''}
    ${v.estado === 'cancelada' ? '<div class="c b g">*** CANCELADA ***</div>' : ''}
    <div class="sep"></div>
    <div>Folio: <b>${esc(v.folio || 'PENDIENTE')}</b></div>
    <div>Fecha: ${esc(v.fecha ? fecha(v.fecha) : new Date().toLocaleString('es-MX'))}</div>
    <div>Atendió: ${esc(v.cajero || '')}${v.caja ? ` · ${esc(v.caja)}` : ''}</div>
    ${v.cliente ? `<div>Cliente: ${esc(v.cliente)}</div>` : ''}
    <div class="sep"></div>
    <table>${lineas}</table>
    <div class="sep"></div>
    <table>
      <tr><td>Artículos</td><td class="d">${esc(String(v.articulos ?? ''))}</td></tr>
      <tr><td>Subtotal</td><td class="d">${esc(dinero(v.subtotal))}</td></tr>
      ${v.descuento > 0 ? `<tr><td>Ahorro</td><td class="d">-${esc(dinero(v.descuento))}</td></tr>` : ''}
      <tr class="tot"><td>TOTAL</td><td class="d">${esc(dinero(v.total))}</td></tr>
      ${(v.pagos || []).map((p) => `<tr><td>${esc(nombreMetodo(p.metodo))}${p.referencia ? ` (${esc(p.referencia)})` : ''}</td><td class="d">${esc(dinero(p.metodo === 'efectivo' ? p.monto + (v.cambio || 0) : p.monto))}</td></tr>`).join('')}
      ${v.cambio > 0 ? `<tr class="b"><td>Cambio</td><td class="d">${esc(dinero(v.cambio))}</td></tr>` : ''}
    </table>
    ${Object.keys(ivas).length ? `<div class="sep"></div>${Object.entries(ivas).map(([k, m]) => `<div>IVA ${k} incluido: ${esc(dinero(m))}</div>`).join('')}` : ''}
    ${v.descuento > 0 ? `<div class="c b ahorro">¡Hoy ahorraste ${esc(dinero(v.descuento))}!</div>` : ''}
    ${v.puntos_ganados > 0 ? `<div>Puntos ganados: ${esc(String(v.puntos_ganados))}${v.cliente_puntos !== undefined && v.cliente_puntos !== null ? ` · Saldo: ${esc(String(r2(v.cliente_puntos)))}` : ''}</div>` : ''}
    ${(v.devoluciones || []).length ? `<div class="sep"></div>${v.devoluciones.map((d) => `<div>Devolución ${esc(fecha(d.fecha))}: -${esc(dinero(d.total))}</div>`).join('')}` : ''}
    <div class="sep"></div>
    ${nota ? `<div class="c b">${esc(nota)}</div>` : ''}
    <div class="c">${esc(t.ticket_pie || '¡Gracias por su compra!')}</div>
    ${v.uid ? `<div class="qr-ticket">${qrSeguro(urlTicket(v))}<div class="c peq">Escanea para tu ticket digital<br>${esc(urlTicket(v))}</div></div>` : ''}
  </div>`;
}

function qrSeguro(t) { try { return svgQr(t, { tam: 240, margen: 2 }); } catch { return ''; } }

export function imprimirTicket(v, opciones = {}) {
  const ancho = Number(estado.tienda.ticket_ancho) === 58 ? 58 : 80;
  imprimirHtml(ticketHtml(v, estado.tienda, opciones), { ancho, titulo: `Ticket ${v.folio || ''}` });
}

export function compartirWhatsApp(v, telefono) {
  const t = estado.tienda;
  const tel = String(telefono || '').replace(/\D/gu, '');
  const msg = `🧾 *${t.tienda_nombre}*\nTicket ${v.folio} · ${fecha(v.fecha)}\nTotal: *${dinero(v.total)}*` +
    `${v.descuento > 0 ? `\nAhorraste: ${dinero(v.descuento)}` : ''}\n\nVer ticket: ${urlTicket(v)}\n\n${t.ticket_pie || '¡Gracias por su compra!'}`;
  const destino = tel.length === 10 ? `52${tel}` : tel;
  window.open(`https://wa.me/${destino}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
}

/** Arqueo por denominación en el corte: contado vs. estimado, con subtotales de billetes y monedas. */
function arqueoTicket(c, filas) {
  const t = c.turno;
  const den = (d) => (Number(d) < 1 ? `${Math.round(Number(d) * 100)}c` : `$${Number(d)}`);
  const subtotales = (o) => {
    let b = 0; let m = 0; let nb = 0; let nm = 0;
    for (const [d, n] of Object.entries(o || {})) { if (Number(d) >= 20) { b += d * n; nb += Number(n); } else { m += d * n; nm += Number(n); } }
    return [[`Billetes (${nb} pz)`, dinero(b)], [`Monedas (${nm} pz)`, dinero(m)]];
  };
  if (t.denominaciones) {
    const filasArq = c.cajon?.arqueo?.length
      ? c.cajon.arqueo.filter((f) => f.contado || f.estimado).map((f) => [`${f.contado} × ${den(f.valor)}${f.diferencia ? ` (${f.diferencia > 0 ? '+' : ''}${f.diferencia})` : ''}`, dinero(f.contado * f.valor)])
      : Object.entries(t.denominaciones).filter(([, n]) => Number(n) > 0).sort((a, b) => b[0] - a[0]).map(([d, n]) => [`${n} × ${den(d)}`, dinero(Number(d) * Number(n))]);
    return `<div class="sep"></div><div class="b">Arqueo${c.cajon?.arqueo?.length ? ' (entre paréntesis: vs. estimado)' : ''}</div><table>${filas(filasArq)}${filas(subtotales(t.denominaciones))}</table>`;
  }
  if (!t.cerrado && c.cajon && Object.keys(c.cajon.piezas || {}).length) {
    const p = Object.entries(c.cajon.piezas).sort((a, b) => b[0] - a[0]).map(([d, n]) => [`${n} × ${den(d)}`, dinero(Number(d) * n)]);
    return `<div class="sep"></div><div class="b">Cajón estimado (precisión ${c.cajon.precision}%)</div><table>${filas(p)}${filas(subtotales(c.cajon.piezas))}</table>`;
  }
  return '';
}

export function corteHtml(c, tienda = estado.tienda) {
  const t = c.turno;
  const filas = (pares) => pares.map(([a, b, cls = '']) => `<tr class="${cls}"><td>${esc(a)}</td><td class="d">${esc(b)}</td></tr>`).join('');
  return `<div class="ticket">
    <div class="c b g">${esc(tienda.tienda_nombre || '')}</div>
    <div class="c b">${t.cerrado ? 'CORTE DE CAJA (Z)' : 'CORTE PARCIAL (X)'}</div>
    <div class="sep"></div>
    <div>${esc(t.caja)} · Turno #${esc(String(t.id))}</div>
    <div>Cajero: ${esc(t.usuario || '')}</div>
    <div>Apertura: ${esc(fecha(t.abierto))}</div>
    ${t.cerrado ? `<div>Cierre: ${esc(fecha(t.cerrado))}${t.cerro ? ` (${esc(t.cerro)})` : ''}</div>` : `<div>Impreso: ${esc(new Date().toLocaleString('es-MX'))}</div>`}
    <div class="sep"></div>
    <table>${filas([
      ['Tickets', String(c.ventas.tickets)], ['Artículos', String(c.ventas.articulos)], ['Venta total', dinero(c.ventas.total), 'b'],
      ['Ticket promedio', dinero(c.ventas.promedio)], ['Descuentos', dinero(c.ventas.descuentos)], ['IVA incluido', dinero(c.ventas.impuestos)],
      ['Canceladas', `${c.canceladas.n} (${dinero(c.canceladas.total)})`],
    ])}</table>
    <div class="sep"></div><div class="b">Por forma de pago</div>
    <table>${filas(Object.entries(c.por_metodo).map(([m, v]) => [nombreMetodo(m), dinero(v)]))}</table>
    <div class="sep"></div><div class="b">Efectivo</div>
    <table>${filas([
      ['Fondo inicial', dinero(t.fondo)], ['+ Ventas en efectivo', dinero(c.por_metodo.efectivo || 0)],
      ['+ Abonos en efectivo', dinero(c.abonos.filter((a) => a.metodo === 'efectivo').reduce((s, a) => s + a.total, 0))],
      ['+ Entradas', dinero(c.entradas)], ['- Salidas', dinero(c.salidas)],
      ['- Devoluciones', dinero(c.devoluciones.filter((d) => d.metodo === 'efectivo').reduce((s, d) => s + d.total, 0))],
      ['= Esperado en caja', dinero(c.efectivo_esperado), 'b'],
      ...(t.cerrado ? [['Contado', dinero(t.contado), 'b'], [t.diferencia >= 0 ? 'Sobrante' : 'Faltante', dinero(Math.abs(t.diferencia)), 'b']] : []),
    ])}</table>
    ${c.movimientos.length ? `<div class="sep"></div><div class="b">Movimientos</div><table>${filas(c.movimientos.map((m) =>
      [`${m.tipo === 'entrada' ? '+' : '-'} ${m.motivo}`, dinero(m.monto)]))}</table>` : ''}
    ${arqueoTicket(c, filas)}
    <div class="sep"></div><br><div class="c">_______________________</div><div class="c">Firma</div>
  </div>`;
}

export function imprimirCorte(c) {
  const ancho = Number(estado.tienda.ticket_ancho) === 58 ? 58 : 80;
  imprimirHtml(corteHtml(c), { ancho, titulo: `Corte ${c.turno.caja}` });
}

/** Cotización impresa con el mismo formato del ticket. */
export function imprimirCotizacion(q) {
  const r = q.datos.resumen;
  const v = {
    folio: q.folio, fecha: q.fecha, cajero: q.usuario, cliente: q.cliente_nombre, articulos: r.articulos, subtotal: r.subtotal,
    descuento: r.descuento, total: r.total, pagos: [], items: r.lineas.map((l) => ({ ...l, iva: 0 })),
  };
  const ancho = Number(estado.tienda.ticket_ancho) === 58 ? 58 : 80;
  imprimirHtml(ticketHtml(v, estado.tienda, {
    titulo: 'COTIZACIÓN', nota: `Precios válidos hasta el ${q.vigencia}${q.notas ? ` · ${q.notas}` : ''}. No es comprobante de pago.`,
  }), { ancho, titulo: `Cotización ${q.folio}` });
}
