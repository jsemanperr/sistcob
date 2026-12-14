// Inicio: panel en vivo del día (meta, ventas por hora vs. ayer, últimas ventas, cajas y avisos).
import {
  api, esc, dinero, numeroFmt, fecha, estado, registrarRuta, ir, $, $$, error,
} from './core.js';
import { accionAviso } from './paleta.js';

const METODO_ICONO = { efectivo: '💵', tarjeta: '💳', transferencia: '🏦', vales: '🎟️', credito: '📒', puntos: '⭐' };

function saludo() {
  const h = new Date(Date.now() + Number(estado.tienda.zona_horaria ?? -6) * 3600_000).getUTCHours();
  return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
}

/** Anillo de progreso de la meta del día. */
function anilloMeta(ventas, meta) {
  const pct = meta > 0 ? ventas / meta : 0;
  const r = 52;
  const c = 2 * Math.PI * r;
  const lleno = Math.min(pct, 1) * c;
  return `<svg viewBox="0 0 130 130" class="anillo" aria-hidden="true">
    <circle cx="65" cy="65" r="${r}" class="pista"/>
    <circle cx="65" cy="65" r="${r}" class="avance ${pct >= 1 ? 'logrado' : ''}" stroke-dasharray="${lleno.toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 65 65)"/>
    <text x="65" y="62" text-anchor="middle" class="pct">${meta > 0 ? `${Math.round(pct * 100)}%` : '—'}</text>
    <text x="65" y="82" text-anchor="middle" class="etq">${meta > 0 ? 'de la meta' : 'sin meta'}</text></svg>`;
}

/** Ventas acumuladas por hora: hoy (área) contra ayer (línea punteada). */
function graficaHoras(hoy, ayer, horaActual) {
  const acum = (filas, hasta = 23) => {
    const m = new Map(filas.map((f) => [f.hora, f.ventas]));
    let s = 0;
    return Array.from({ length: hasta + 1 }, (_, h) => (s += m.get(h) || 0));
  };
  const a = acum(hoy, horaActual);
  const b = acum(ayer);
  const max = Math.max(...a, ...b, 1);
  const W = 640; const H = 200; const P = 46;
  const corto = (v) => (v >= 1000 ? `$${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `$${Math.round(v)}`);
  const x = (h) => P + (h / 23) * (W - P - 10);
  const y = (v) => H - 24 - (v / max) * (H - 40);
  const linea = (arr) => arr.map((v, h) => `${h ? 'L' : 'M'}${x(h).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = a.length ? `${linea(a)} L${x(a.length - 1).toFixed(1)},${y(0)} L${x(0)},${y(0)} Z` : '';
  const marcas = [0, 6, 12, 18, 23].map((h) => `<text x="${x(h)}" y="${H - 6}" text-anchor="middle">${h}h</text>`).join('');
  const guias = [0.5, 1].map((f) => `<line x1="${P}" x2="${W - 10}" y1="${y(max * f)}" y2="${y(max * f)}" class="guia"/><text x="${P - 4}" y="${y(max * f) + 4}" text-anchor="end">${esc(corto(max * f))}</text>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="grafica graf-horas" role="img" aria-label="Ventas acumuladas por hora, hoy contra ayer">
    <defs><linearGradient id="g-hoy" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--azul-2)" stop-opacity=".35"/><stop offset="1" stop-color="var(--azul-2)" stop-opacity="0"/></linearGradient></defs>
    ${guias}<path d="${linea(b)}" class="ayer"/>${area ? `<path d="${area}" fill="url(#g-hoy)"/><path d="${linea(a)}" class="hoy"/>` : ''}
    ${a.length ? `<circle cx="${x(a.length - 1)}" cy="${y(a[a.length - 1])}" r="4.5" class="punto"/>` : ''}${marcas}</svg>`;
}

async function render(cont) {
  let timer = null;
  let vivo = true;
  const pintar = async (primera) => {
    let d;
    try { d = await api('/inicio'); } catch (e) { if (primera) throw e; return; }
    if (!vivo) return;
    const k = d.kpis;
    const horaActual = new Date(Date.now() + Number(estado.tienda.zona_horaria ?? -6) * 3600_000).getUTCHours();
    const ayerHastaAhora = d.por_hora_ayer.filter((h) => h.hora <= horaActual).reduce((s, h) => s + h.ventas, 0);
    const vs = ayerHastaAhora > 0 ? Math.round((k.ventas - ayerHastaAhora) / ayerHastaAhora * 100) : null;
    const falta = d.meta > 0 ? Math.max(d.meta - k.ventas, 0) : 0;
    cont.innerHTML = `
      <div class="inicio-cab">
        <div><p class="muted">${esc(saludo())}, ${esc(estado.usuario.nombre.split(' ')[0])} 👋</p><h1>${esc(d.tienda)}</h1>
          <p class="muted">${esc(fecha(`${d.hoy} 12:00:00`, { hora: false }))} · <span class="vivo">● En vivo</span></p></div>
        <div class="acciones-rapidas">
          <button class="btn primary lg" data-ir="venta">🛒 Vender</button>
          ${estado.permisos.includes('gastos') ? '<button class="btn lg" data-a="gasto">🧾 Gasto</button>' : ''}
          ${estado.permisos.includes('productos') ? '<button class="btn lg" data-ir="etiquetas">🏷 Etiquetas</button>' : ''}
          <button class="btn lg" data-a="buscar">🔍 Buscar <kbd>Ctrl K</kbd></button>
        </div>
      </div>
      <div class="inicio-grid">
        <section class="card meta-card">
          ${anilloMeta(k.ventas, d.meta)}
          <div>
            <div class="etq">Ventas de hoy</div>
            <div class="grande">${esc(dinero(k.ventas))}</div>
            <div class="sub">${vs === null ? 'Ayer a esta hora no había ventas' : `<span class="${vs >= 0 ? 'sube' : 'baja'}">${vs >= 0 ? '▲' : '▼'} ${Math.abs(vs)}%</span> vs. ayer a esta hora`}</div>
            <div class="sub">${d.meta > 0 ? (falta > 0 ? `Faltan <b>${esc(dinero(falta))}</b> para la meta de ${esc(dinero(d.meta))}` : '🎉 ¡Meta del día lograda!') : `<a href="#/config">Ponle una meta diaria</a>`}</div>
          </div>
        </section>
        <div class="kpis mini">
          <div class="kpi"><div class="etq">Tickets</div><div class="val">${numeroFmt(k.tickets)}</div><div class="sub">Promedio ${esc(dinero(k.promedio))}</div></div>
          <div class="kpi"><div class="etq">Utilidad bruta</div><div class="val">${esc(dinero(k.utilidad))}</div><div class="sub">Margen ${numeroFmt(k.margen, 1)}%</div></div>
          <div class="kpi"><div class="etq">Gastos</div><div class="val">${esc(dinero(k.gastos))}</div><div class="sub">${k.gastos_n} registrado${k.gastos_n === 1 ? '' : 's'}</div></div>
          <div class="kpi"><div class="etq">Utilidad neta</div><div class="val ${k.utilidad_neta < 0 ? 'negativo' : ''}">${esc(dinero(k.utilidad_neta))}</div><div class="sub">Después de gastos</div></div>
        </div>
        <section class="card span-2">
          <div class="card-cab"><h2>Ventas acumuladas</h2><span class="leyenda"><i class="l-hoy"></i>Hoy <i class="l-ayer"></i>Ayer</span></div>
          ${graficaHoras(d.por_hora, d.por_hora_ayer, horaActual)}
        </section>
        <section class="card">
          <div class="card-cab"><h2>Avisos</h2>${d.avisos.length ? `<span class="badge ${d.avisos.some((a) => a.nivel === 'alto') ? 'rojo' : 'ambar'}">${d.avisos.length}</span>` : ''}</div>
          ${d.avisos.length ? `<div class="lista-avisos">${d.avisos.map((a, i) => `<button class="aviso nivel-${esc(a.nivel)}" data-aviso="${i}">
            <span class="ico">${esc(a.icono)}</span><span><b>${esc(a.titulo)}</b><small>${esc(a.detalle)}</small></span></button>`).join('')}</div>`
    : '<div class="vacio chico">✅ Todo en orden</div>'}
        </section>
        <section class="card">
          <div class="card-cab"><h2>Últimas ventas</h2><a href="#/ventas">Ver todas</a></div>
          ${d.ultimas.length ? `<div class="feed">${d.ultimas.map((v) => `<a class="feed-fila ${v.estado === 'cancelada' ? 'cancelada' : ''}" href="#/ventas/${v.id}">
            <span class="ico">${METODO_ICONO[v.metodo] || '🧾'}</span>
            <span class="txt"><b>#${String(v.id).padStart(6, '0')}</b> ${esc(v.cliente || v.cajero)}<small>${esc(v.fecha.slice(11, 16))} · ${esc(v.caja || '')} · ${numeroFmt(v.articulos, Number.isInteger(v.articulos) ? 0 : 1)} art.</small></span>
            <span class="monto">${esc(dinero(v.total))}</span></a>`).join('')}</div>` : '<div class="vacio chico">Aún no hay ventas</div>'}
        </section>
        <section class="card">
          <div class="card-cab"><h2>Cajas abiertas</h2><a href="#/caja">Cortes</a></div>
          ${d.cajas.length ? d.cajas.map((c) => `<div class="caja-viva"><div><b>${esc(c.caja)}</b><small>${esc(c.usuario)} · desde ${esc(fecha(c.abierto).slice(11))}</small></div>
            <div class="num"><b>${esc(dinero(c.efectivo))}</b><small>en cajón · ${c.tickets} tickets</small></div></div>`).join('') : '<div class="vacio chico">💤 No hay cajas abiertas</div>'}
        </section>
        <section class="card">
          <div class="card-cab"><h2>Lo más vendido hoy</h2></div>
          ${d.top.length ? `<ol class="top-lista">${d.top.map((p) => `<li><span>${esc(p.nombre)}</span><b>${esc(dinero(p.ventas))}</b></li>`).join('')}</ol>` : '<div class="vacio chico">Sin ventas todavía</div>'}
        </section>
      </div>`;
    $$('[data-ir]', cont).forEach((b) => b.addEventListener('click', () => ir(b.dataset.ir)));
    $('[data-a="buscar"]', cont)?.addEventListener('click', () => window.dispatchEvent(new Event('pos:paleta')));
    $('[data-a="gasto"]', cont)?.addEventListener('click', async () => {
      const { nuevoGasto } = await import('./gastos.js');
      if (await nuevoGasto()) pintar();
    });
    $$('[data-aviso]', cont).forEach((b) => b.addEventListener('click', () => accionAviso(d.avisos[Number(b.dataset.aviso)])));
  };
  await pintar(true);
  timer = setInterval(() => { if (!document.hidden) pintar().catch(error); }, 30_000);
  return { salir: () => { vivo = false; clearInterval(timer); } };
}

registrarRuta('inicio', { titulo: 'Inicio', icono: '🏠', grupo: 'Operación', permiso: 'reportes', orden: -1, render });
