// Reportes: tablero de ventas con KPIs, gráficas SVG hechas a mano y tablas.
import {
  api, descargar, html, crudo, esc, dinero, cantidad, numeroFmt, hoyLocal, error, toast, tabla, encabezado, registrarRuta, puede, $, $$,
} from './core.js';
import { colorSeguro } from './bo-comun.js';

const METODOS = {
  efectivo: '💵 Efectivo', tarjeta: '💳 Tarjeta', transferencia: '🏦 Transferencia', vales: '🎟️ Vales', credito: '📒 Crédito', puntos: '⭐ Puntos',
};
const RANGOS = [
  { id: 'hoy', texto: 'Hoy' }, { id: 'ayer', texto: 'Ayer' }, { id: '7d', texto: '7 días' }, { id: '30d', texto: '30 días' },
  { id: 'mes', texto: 'Este mes' }, { id: 'mesant', texto: 'Mes pasado' },
];
// Recuerda el periodo elegido mientras la pestaña esté abierta.
let periodo = { id: 'hoy', desde: null, hasta: null };

const fechaCorta = (d) => d.split('-').reverse().join('/');
const sumarDias = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
function calcularRango(id) {
  const hoy = hoyLocal();
  switch (id) {
    case 'ayer': { const a = hoyLocal(-1); return { desde: a, hasta: a }; }
    case '7d': return { desde: hoyLocal(-6), hasta: hoy };
    case '30d': return { desde: hoyLocal(-29), hasta: hoy };
    case 'mes': return { desde: `${hoy.slice(0, 8)}01`, hasta: hoy };
    case 'mesant': {
      const [y, m] = hoy.split('-').map(Number);
      const ini = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
      const fin = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
      return { desde: ini, hasta: fin };
    }
    default: return { desde: hoy, hasta: hoy };
  }
}

const pct = (n) => `${Number(n || 0).toLocaleString('es-MX', { maximumFractionDigits: 1 })} %`;
function variacion(actual, previo, { invertir = false } = {}) {
  if (!previo) return actual ? '<span class="muted">Sin datos del periodo anterior</span>' : '';
  const v = ((actual - previo) / previo) * 100;
  if (!Number.isFinite(v)) return '';
  const sube = v >= 0;
  const bueno = invertir ? !sube : sube;
  return `<span class="${Math.abs(v) < 0.05 ? '' : bueno ? 'sube' : 'baja'}">${sube ? '▲' : '▼'} ${esc(pct(Math.abs(v)))}</span> vs. periodo anterior`;
}
function dineroEje(v) {
  const a = Math.abs(v);
  if (a >= 1e6) return `$${(v / 1e6).toLocaleString('es-MX', { maximumFractionDigits: 1 })}M`;
  if (a >= 1e4) return `$${(v / 1e3).toLocaleString('es-MX', { maximumFractionDigits: 0 })}k`;
  return `$${v.toLocaleString('es-MX', { maximumFractionDigits: 0 })}`;
}
function escalaBonita(max, marcas = 4) {
  if (!(max > 0)) return { tope: 1000, paso: 250 };
  const bruto = max / marcas;
  const mag = 10 ** Math.floor(Math.log10(bruto));
  const paso = Math.max([1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= bruto), 1);
  return { tope: paso * Math.ceil(max / paso), paso };
}

/**
 * Gráfica de columnas o línea con área (SVG). datos: [{etq, valor, tip}]
 * modo: 'barras' | 'linea'. Cada marca lleva data-tip para el tooltip.
 */
function graficaSvg(datos, { modo = 'barras', alto = 230, ancho = 760, cadaEtq = 1, formato = dineroEje } = {}) {
  const izq = 56; const der = 10; const arr = 12; const abj = 26;
  const w = ancho - izq - der; const h = alto - arr - abj;
  const max = Math.max(...datos.map((d) => d.valor), 0);
  const { tope, paso } = escalaBonita(max);
  const y = (v) => arr + h - (v / tope) * h;
  const slot = w / Math.max(datos.length, 1);
  const cx = (i) => izq + slot * i + slot / 2;
  let s = `<svg class="grafica" viewBox="0 0 ${ancho} ${alto}" role="img" preserveAspectRatio="xMidYMid meet">`;
  for (let v = 0; v <= tope + paso / 2; v += paso) {
    s += `<line x1="${izq}" x2="${ancho - der}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="bo-grid"/>`;
    s += `<text x="${izq - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${esc(formato(v))}</text>`;
  }
  datos.forEach((d, i) => {
    if (i % cadaEtq === 0) s += `<text x="${cx(i).toFixed(1)}" y="${alto - 8}" text-anchor="middle">${esc(d.etq)}</text>`;
  });
  if (modo === 'linea') {
    const pts = datos.map((d, i) => `${cx(i).toFixed(1)},${y(d.valor).toFixed(1)}`);
    if (pts.length) {
      s += `<path class="bo-area" d="M${cx(0).toFixed(1)},${y(0).toFixed(1)} L${pts.join(' L')} L${cx(datos.length - 1).toFixed(1)},${y(0).toFixed(1)} Z"/>`;
      s += `<path class="bo-linea" d="M${pts.join(' L')}"/>`;
      const ultimo = datos.length - 1;
      s += `<circle class="bo-punto" cx="${cx(ultimo).toFixed(1)}" cy="${y(datos[ultimo].valor).toFixed(1)}" r="4"/>`;
    }
  } else {
    const bw = Math.min(24, Math.max(slot - 2, 2) * 0.72);
    datos.forEach((d, i) => {
      if (!(d.valor > 0)) return;
      const x = cx(i) - bw / 2; const top = y(d.valor); const base = y(0);
      const r = Math.min(4, bw / 2, base - top);
      s += `<path class="bo-barra" d="M${x.toFixed(1)},${base.toFixed(1)} V${(top + r).toFixed(1)} Q${x.toFixed(1)},${top.toFixed(1)} ${(x + r).toFixed(1)},${top.toFixed(1)}
        H${(x + bw - r).toFixed(1)} Q${(x + bw).toFixed(1)},${top.toFixed(1)} ${(x + bw).toFixed(1)},${(top + r).toFixed(1)} V${base.toFixed(1)} Z"/>`;
    });
  }
  // Zonas de contacto (más grandes que la marca) para el tooltip.
  datos.forEach((d, i) => {
    s += `<rect class="bo-hit" x="${(izq + slot * i).toFixed(1)}" y="${arr}" width="${slot.toFixed(1)}" height="${h}" data-tip="${esc(d.tip)}" data-x="${cx(i).toFixed(1)}" data-y="${y(d.valor).toFixed(1)}"/>`;
  });
  s += `<line class="bo-guia oculto" x1="0" x2="0" y1="${arr}" y2="${arr + h}"/></svg>`;
  return `<div class="bo-graf">${s}<div class="bo-tip oculto" role="tooltip"></div></div>`;
}
function activarTips(raiz) {
  $$('.bo-graf', raiz).forEach((g) => {
    const tip = $('.bo-tip', g);
    const guia = $('.bo-guia', g);
    const svg = $('svg', g);
    g.addEventListener('mousemove', (e) => {
      const r = e.target.closest('[data-tip]');
      if (!r) { tip.classList.add('oculto'); guia.classList.add('oculto'); return; }
      tip.textContent = r.dataset.tip;
      tip.classList.remove('oculto');
      guia.setAttribute('x1', r.dataset.x); guia.setAttribute('x2', r.dataset.x);
      guia.classList.remove('oculto');
      const caja = g.getBoundingClientRect();
      const escala = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
      const px = Number(r.dataset.x) * escala; const py = Number(r.dataset.y) * escala;
      const izq = Math.min(Math.max(px - tip.offsetWidth / 2, 0), caja.width - tip.offsetWidth);
      tip.style.left = `${izq}px`;
      tip.style.top = `${Math.max(py - tip.offsetHeight - 10, 0)}px`;
    });
    g.addEventListener('mouseleave', () => { tip.classList.add('oculto'); guia.classList.add('oculto'); });
  });
}
function barrasH(filas, { color = () => null } = {}) {
  const total = filas.reduce((s, f) => s + (Number(f.valor) || 0), 0);
  const max = Math.max(...filas.map((f) => Number(f.valor) || 0), 0);
  if (!filas.length || !max) return '<div class="vacio">Sin ventas en el periodo</div>';
  return `<div class="barras-h">${filas.map((f) => {
    const c = color(f);
    return `<div class="fila" title="${esc(`${f.etq}: ${dinero(f.valor)}${f.extra ? ` · ${f.extra}` : ''}`)}"><span class="bo-etq">${esc(f.etq)}</span>
      <div class="barra"><i style="width:${Math.max((f.valor / max) * 100, 0.5).toFixed(1)}%${c ? `;background:${colorSeguro(c)}` : ''}"></i></div>
      <span class="num"><b>${esc(dinero(f.valor))}</b> <small class="muted">${esc(pct(total ? (f.valor / total) * 100 : 0))}</small></span></div>`;
  }).join('')}</div>`;
}

registrarRuta('reportes', {
  titulo: 'Reportes', icono: '📊', grupo: 'Análisis', permiso: 'reportes',
  render: async (cont) => {
    if (!periodo.desde) Object.assign(periodo, calcularRango(periodo.id));
    cont.innerHTML = `${encabezado('Reportes', '<button type="button" class="btn" id="r-csv">⬇️ Exportar ventas CSV</button>')}
      <div class="toolbar bo-rangos">
        <div class="bo-chips" id="r-chips">${RANGOS.map((r) => `<button type="button" class="chip" data-r="${r.id}">${esc(r.texto)}</button>`).join('')}</div>
        <span class="espacio"></span>
        <label class="bo-fecha"><span class="muted">Del</span><input type="date" id="r-desde" max="${esc(hoyLocal())}"></label>
        <label class="bo-fecha"><span class="muted">al</span><input type="date" id="r-hasta" max="${esc(hoyLocal())}"></label>
      </div>
      <div id="r-cuerpo"><div class="vacio">Cargando…</div></div>`;
    const cuerpo = $('#r-cuerpo', cont);
    let consulta = 0;

    const marcar = () => {
      $$('[data-r]', cont).forEach((b) => b.classList.toggle('activo', b.dataset.r === periodo.id));
      $('#r-desde', cont).value = periodo.desde;
      $('#r-hasta', cont).value = periodo.hasta;
    };
    const cargar = async () => {
      marcar();
      const n = ++consulta;
      cuerpo.classList.add('bo-cargando');
      try {
        const d = await api('/reportes/dashboard', { query: { desde: periodo.desde, hasta: periodo.hasta } });
        if (n !== consulta) return;
        pintar(d);
      } catch (e) {
        error(e);
        cuerpo.innerHTML = `<div class="vacio">No se pudo cargar el reporte: ${esc(e.message)}</div>`;
      } finally { cuerpo.classList.remove('bo-cargando'); }
    };

    const pintar = (d) => {
      const k = d.kpis;
      const dias = Math.round((Date.parse(d.hasta) - Date.parse(d.desde)) / 86400_000) + 1;
      const promPrevio = k.tickets_previo ? k.ventas_previo / k.tickets_previo : 0;
      const sinVentas = !k.tickets;

      // Serie diaria completa (rellena días sin ventas).
      const porDia = new Map(d.por_dia.map((x) => [x.dia, x]));
      const serieDia = [];
      for (let f = d.desde, i = 0; f <= d.hasta && i < 400; f = sumarDias(f, 1), i++) {
        const x = porDia.get(f) || { ventas: 0, tickets: 0, utilidad: 0 };
        serieDia.push({ etq: fechaCorta(f).slice(0, 5), valor: Number(x.ventas) || 0, tip: `${fechaCorta(f)}\nVentas: ${dinero(x.ventas)}\nTickets: ${numeroFmt(x.tickets)}\nUtilidad: ${dinero(x.utilidad)}` });
      }
      const porHora = new Map(d.por_hora.map((x) => [x.hora, x]));
      const serieHora = Array.from({ length: 24 }, (_, h) => {
        const x = porHora.get(h) || { ventas: 0, tickets: 0 };
        return { etq: `${h}h`, valor: Number(x.ventas) || 0, tip: `${String(h).padStart(2, '0')}:00 – ${String(h).padStart(2, '0')}:59\nVentas: ${dinero(x.ventas)}\nTickets: ${numeroFmt(x.tickets)}` };
      });
      const horaPico = d.por_hora.reduce((m, x) => (!m || x.ventas > m.ventas ? x : m), null);

      cuerpo.innerHTML = html`<p class="muted bo-periodo">${d.desde === d.hasta ? `Día ${fechaCorta(d.desde)}` : `Del ${fechaCorta(d.desde)} al ${fechaCorta(d.hasta)} · ${dias} días`}</p>
      <div class="kpis">
        <div class="kpi"><div class="etq">Ventas</div><div class="val">${dinero(k.ventas)}</div><div class="sub">${crudo(variacion(k.ventas, k.ventas_previo))}</div></div>
        <div class="kpi"><div class="etq">Tickets</div><div class="val">${numeroFmt(k.tickets)}</div><div class="sub">${crudo(variacion(k.tickets, k.tickets_previo))}</div></div>
        <div class="kpi"><div class="etq">Ticket promedio</div><div class="val">${dinero(k.promedio)}</div><div class="sub">${crudo(variacion(k.promedio, promPrevio))}</div></div>
        <div class="kpi"><div class="etq">Utilidad bruta</div><div class="val">${dinero(k.utilidad)}</div><div class="sub">Margen ${pct(k.margen)}</div></div>
        <div class="kpi"><div class="etq">Artículos vendidos</div><div class="val">${numeroFmt(k.articulos, Number.isInteger(k.articulos) ? 0 : 1)}</div><div class="sub">${k.tickets ? `${numeroFmt(k.articulos / k.tickets, 1)} por ticket` : '—'}</div></div>
        <div class="kpi"><div class="etq">Gastos</div><div class="val">${dinero(k.gastos)}</div><div class="sub">${k.gastos_n} registro${k.gastos_n === 1 ? '' : 's'}</div></div>
        <div class="kpi"><div class="etq">Utilidad neta</div><div class="val ${k.utilidad_neta < 0 ? 'negativo' : ''}">${dinero(k.utilidad_neta)}</div><div class="sub">Utilidad bruta − gastos</div></div>
        <div class="kpi"><div class="etq">Descuentos</div><div class="val">${dinero(k.descuentos)}</div><div class="sub">${k.ventas ? `${pct((k.descuentos / (k.ventas + k.descuentos)) * 100)} del bruto` : '—'}</div></div>
        <div class="kpi"><div class="etq">Devoluciones</div><div class="val ${k.devoluciones ? 'baja' : ''}">${dinero(k.devoluciones)}</div><div class="sub">${numeroFmt(k.devoluciones_n)} devoluciones · netas ${dinero(k.ventas_netas)}</div></div>
        <div class="kpi"><div class="etq">Canceladas</div><div class="val ${k.canceladas ? 'baja' : ''}">${numeroFmt(k.canceladas)}</div><div class="sub">${dinero(k.canceladas_total)} cancelado</div></div>
        <div class="kpi"><div class="etq">Cartera de crédito</div><div class="val">${dinero(k.cartera)}</div><div class="sub">${numeroFmt(k.deudores)} clientes con adeudo (al día de hoy)</div></div>
      </div>
      ${sinVentas ? crudo('<div class="vacio" style="margin-bottom:16px">No hay ventas en este periodo. Prueba con otro rango de fechas.</div>') : ''}
      <div class="card"><h2>Ventas por día</h2>${crudo(dias > 1 ? graficaSvg(serieDia, {
        modo: serieDia.length > 31 ? 'linea' : 'barras', cadaEtq: Math.max(1, Math.ceil(serieDia.length / 12)),
      }) : `<p class="muted">Elige un rango de varios días para ver la tendencia. Ventas del día: <b>${esc(dinero(k.ventas))}</b>.</p>`)}</div>
      <div class="grid-2 bo-sep">
        <div class="card"><h2>Ventas por hora ${horaPico ? html`<small class="muted">· hora pico ${String(horaPico.hora).padStart(2, '0')}:00</small>` : ''}</h2>
          ${crudo(graficaSvg(serieHora, { cadaEtq: 3, alto: 220, ancho: 560 }))}</div>
        <div class="card"><h2>Formas de pago</h2>${crudo(barrasH(d.por_metodo.map((m) => ({ etq: METODOS[m.metodo] || m.metodo, valor: m.total, extra: `${m.n} pagos` }))))}</div>
      </div>
      <div class="grid-2 bo-sep">
        <div class="card"><h2>Ventas por categoría</h2>${crudo(barrasH(d.por_categoria.map((c) => ({ etq: c.categoria, valor: c.ventas, color: c.color, extra: `utilidad ${dinero(c.utilidad)}` })), { color: (f) => f.color }))}</div>
        <div class="card"><h2>Por cajero</h2><div id="r-cajeros"></div></div>
      </div>
      <div class="card bo-sep"><h2>Productos más vendidos</h2><div id="r-top"></div></div>
      <div class="grid-2 bo-sep">
        <div class="card"><h2>Mejores clientes</h2><div id="r-clientes"></div></div>
        <div class="card"><h2>Bajo stock</h2><div id="r-bajo"></div></div>
      </div>`.toString();

      $('#r-cajeros', cuerpo).innerHTML = tabla([
        { titulo: 'Cajero', valor: (c) => esc(c.cajero) },
        { titulo: 'Tickets', clase: 'num', valor: (c) => esc(numeroFmt(c.tickets)) },
        { titulo: 'Ventas', clase: 'num', valor: (c) => `<b>${esc(dinero(c.ventas))}</b>` },
        { titulo: 'Promedio', clase: 'num', valor: (c) => esc(dinero(c.promedio)) },
      ], d.por_cajero, { vacio: 'Sin ventas en el periodo' });
      $('#r-top', cuerpo).innerHTML = tabla([
        { titulo: '#', clase: 'num', valor: (p) => esc(d.top_productos.indexOf(p) + 1) },
        { titulo: 'Producto', valor: (p) => esc(p.nombre) },
        { titulo: 'Cantidad', clase: 'num', valor: (p) => esc(cantidad(p.cantidad, p.unidad)) },
        { titulo: 'Ventas', clase: 'num', valor: (p) => `<b>${esc(dinero(p.ventas))}</b>` },
        { titulo: 'Utilidad', clase: 'num', valor: (p) => `<span class="${p.utilidad < 0 ? 'bo-neg' : ''}">${esc(dinero(p.utilidad))}</span>` },
        { titulo: 'Margen', clase: 'num', valor: (p) => esc(p.ventas ? pct((p.utilidad / p.ventas) * 100) : '—') },
      ], d.top_productos, { vacio: 'Sin ventas en el periodo' });
      $('#r-clientes', cuerpo).innerHTML = tabla([
        { titulo: 'Cliente', valor: (c) => esc(c.nombre) },
        { titulo: 'Compras', clase: 'num', valor: (c) => esc(numeroFmt(c.compras)) },
        { titulo: 'Ventas', clase: 'num', valor: (c) => `<b>${esc(dinero(c.ventas))}</b>` },
      ], d.top_clientes, { vacio: 'Ninguna venta tuvo cliente asignado' });
      $('#r-bajo', cuerpo).innerHTML = tabla([
        { titulo: 'Producto', valor: (p) => (puede('inventario') ? `<a href="#/inventario/ajustes/${p.id}">${esc(p.nombre)}</a>` : esc(p.nombre)) },
        { titulo: 'Existencia', clase: 'num', valor: (p) => `<span class="badge ${p.stock <= 0 ? 'rojo' : 'ambar'}">${esc(cantidad(p.stock, p.unidad))}</span>` },
        { titulo: 'Mínimo', clase: 'num', valor: (p) => esc(cantidad(p.stock_min, p.unidad)) },
      ], d.bajo_stock, { vacio: 'Todo el inventario está por encima del mínimo' });
      activarTips(cuerpo);
    };

    $$('[data-r]', cont).forEach((b) => b.addEventListener('click', () => {
      periodo = { id: b.dataset.r, ...calcularRango(b.dataset.r) };
      cargar();
    }));
    const porFechas = () => {
      let desde = $('#r-desde', cont).value;
      let hasta = $('#r-hasta', cont).value;
      if (!desde || !hasta) return;
      if (hasta < desde) [desde, hasta] = [hasta, desde];
      if ((Date.parse(hasta) - Date.parse(desde)) / 86400_000 > 366) return toast('El rango máximo es de un año', 'aviso');
      periodo = { id: 'personalizado', desde, hasta };
      cargar();
    };
    $('#r-desde', cont).addEventListener('change', porFechas);
    $('#r-hasta', cont).addEventListener('change', porFechas);
    $('#r-csv', cont).addEventListener('click', async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try { await descargar('/reportes/ventas.csv', { desde: periodo.desde, hasta: periodo.hasta }); toast('Descarga lista'); } catch (err) { error(err); } finally { b.disabled = false; }
    });
    await cargar();
  },
});
