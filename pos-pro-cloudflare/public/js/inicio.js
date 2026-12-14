// Inicio: panel en vivo del día (meta, KPIs con tendencia, ventas por hora vs. ayer, semana, formas de pago,
// lo más vendido, cajas con su efectivo, últimas ventas y avisos). Se actualiza cada 30 s sin parpadear.
import {
  api, esc, dinero, numeroFmt, fecha, estado, registrarRuta, ir, $, $$, error,
} from './core.js';
import { accionAviso } from './paleta.js';
import { svgBillete, svgMoneda } from './arte-dinero.js';

const METODO = {
  efectivo: ['💵', 'Efectivo', '#16a34a'], tarjeta: ['💳', 'Tarjeta', '#2563eb'], transferencia: ['🏦', 'Transferencia', '#7c3aed'],
  vales: ['🎟️', 'Vales', '#ea580c'], credito: ['📒', 'Crédito', '#db2777'], puntos: ['⭐', 'Puntos', '#ca8a04'],
};
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const corto = (v) => (Math.abs(v) >= 1000 ? `$${(v / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1)}k` : `$${Math.round(v)}`);
const horaTienda = () => new Date(Date.now() + Number(estado.tienda.zona_horaria ?? -6) * 3600_000);

function saludo() {
  const h = horaTienda().getUTCHours();
  return h < 12 ? ['Buenos días', '☀️'] : h < 19 ? ['Buenas tardes', '🌤️'] : ['Buenas noches', '🌙'];
}

/** Anillo de la meta con degradado. */
function anilloMeta(ventas, meta) {
  const pct = meta > 0 ? ventas / meta : 0;
  const r = 54;
  const c = 2 * Math.PI * r;
  const lleno = Math.min(pct, 1) * c;
  const ang = Math.min(pct, 1) * 2 * Math.PI - Math.PI / 2;
  return `<svg viewBox="0 0 140 140" class="anillo" aria-hidden="true">
    <defs><linearGradient id="g-meta" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${pct >= 1 ? '#22c55e' : '#38bdf8'}"/><stop offset="1" stop-color="${pct >= 1 ? '#15803d' : '#6366f1'}"/></linearGradient></defs>
    <circle cx="70" cy="70" r="${r}" class="pista"/>
    <circle cx="70" cy="70" r="${r}" class="avance" stroke="url(#g-meta)" stroke-dasharray="${lleno.toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 70 70)"/>
    ${pct > 0 ? `<circle cx="${(70 + r * Math.cos(ang)).toFixed(1)}" cy="${(70 + r * Math.sin(ang)).toFixed(1)}" r="7" class="cabeza"/>` : ''}
    <text x="70" y="68" text-anchor="middle" class="pct" ${meta > 0 ? `data-contar="${Math.round(pct * 100)}" data-formato="pct" data-clave="meta-pct"` : ''}>${meta > 0 ? `${Math.round(pct * 100)}%` : '—'}</text>
    <text x="70" y="88" text-anchor="middle" class="etq">${meta > 0 ? 'de la meta' : 'sin meta'}</text></svg>`;
}

/** Mini gráfica de tendencia (7 días). */
function chispa(valores, color) {
  const W = 120; const H = 34;
  const max = Math.max(...valores, 1);
  const x = (i) => (i / (valores.length - 1)) * W;
  const y = (v) => H - 3 - (Math.max(v, 0) / max) * (H - 8);
  const linea = valores.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const id = `ch${Math.random().toString(36).slice(2, 7)}`;
  return `<svg viewBox="0 0 ${W} ${H}" class="chispa" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".35"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    <path d="${linea} L${W},${H} L0,${H} Z" fill="url(#${id})"/><path d="${linea}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" class="trazo" pathLength="1"/></svg>`;
}

function kpi({ icono, color, etq, valor, formato = 'dinero', clave, sub, valores, negativo = false }) {
  return `<div class="kpi kpi-pro" style="--kc:${color}">
    <div class="kpi-top"><span class="kpi-ico">${icono}</span><div class="etq">${esc(etq)}</div></div>
    <div class="val ${negativo ? 'negativo' : ''}" data-contar="${valor}" data-formato="${formato}" data-clave="${clave}">${formato === 'dinero' ? esc(dinero(valor)) : esc(numeroFmt(valor))}</div>
    <div class="sub">${sub}</div>
    ${valores ? chispa(valores, color) : ''}</div>`;
}

/** Ventas por hora: barras de cada hora + acumulado de hoy (área) contra ayer (punteado), con guía al pasar el mouse. */
function graficaHoras(hoy, ayer, horaActual) {
  const porHora = (filas) => { const m = new Map(filas.map((f) => [f.hora, f.ventas])); return Array.from({ length: 24 }, (_, h) => m.get(h) || 0); };
  const hh = porHora(hoy); const ha = porHora(ayer);
  const acum = (arr, hasta = 23) => { let s = 0; return arr.slice(0, hasta + 1).map((v) => (s += v)); };
  const a = acum(hh, horaActual); const b = acum(ha);
  const max = Math.max(...a, ...b, 1);
  const maxH = Math.max(...hh, ...ha, 1);
  const W = 680; const H = 230; const P = 48; const B = 26;
  const x = (h) => P + (h / 23) * (W - P - 14);
  const y = (v) => H - B - (v / max) * (H - B - 18);
  const anchoBarra = ((W - P - 14) / 23) * 0.56;
  const linea = (arr) => arr.map((v, h) => `${h ? 'L' : 'M'}${x(h).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = a.length ? `${linea(a)} L${x(a.length - 1).toFixed(1)},${y(0)} L${x(0)},${y(0)} Z` : '';
  const barras = hh.map((v, h) => (v > 0 ? `<rect class="barra-h" style="--i:${h}" x="${(x(h) - anchoBarra / 2).toFixed(1)}" width="${anchoBarra.toFixed(1)}"
    y="${(H - B - (v / maxH) * 56).toFixed(1)}" height="${((v / maxH) * 56).toFixed(1)}" rx="3"/>` : '')).join('');
  const marcas = [0, 3, 6, 9, 12, 15, 18, 21].map((h) => `<text x="${x(h)}" y="${H - 7}" text-anchor="${h === 23 ? 'end' : h === 0 ? 'start' : 'middle'}">${h}h</text>`).join('');
  const guias = [0.25, 0.5, 0.75, 1].map((f) => `<line x1="${P}" x2="${W - 14}" y1="${y(max * f)}" y2="${y(max * f)}" class="guia"/><text class="eje-y" x="${P - 6}" y="${y(max * f) + 4}" text-anchor="end">${esc(corto(max * f))}</text>`).join('');
  const datos = esc(JSON.stringify({ hh, ha, a, b }));
  return `<div class="graf-cont" data-horas="${datos}">
    <svg viewBox="0 0 ${W} ${H}" class="grafica graf-horas" role="img" aria-label="Ventas por hora, hoy contra ayer">
    <defs><linearGradient id="g-hoy" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#6366f1" stop-opacity=".38"/><stop offset="1" stop-color="#38bdf8" stop-opacity="0"/></linearGradient>
      <linearGradient id="g-linea" x1="0" x2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset="1" stop-color="#6366f1"/></linearGradient></defs>
    ${guias}${barras}<path d="${linea(b)}" class="ayer"/>${area ? `<path d="${area}" fill="url(#g-hoy)" class="area-hoy"/><path d="${linea(a)}" class="hoy" pathLength="1"/>` : ''}
    ${a.length ? `<circle cx="${x(a.length - 1)}" cy="${y(a[a.length - 1])}" r="5" class="pulso"/><circle cx="${x(a.length - 1)}" cy="${y(a[a.length - 1])}" r="5" class="punto"/>` : ''}
    <line class="cursor" x1="0" x2="0" y1="12" y2="${H - B}"/>${marcas}
    <rect class="captura" x="${P}" y="0" width="${W - P - 14}" height="${H - B}" fill="transparent"/></svg>
    <div class="tip-graf"></div></div>`;
}

function conectarHoras(cont, horaActual) {
  const g = $('.graf-cont', cont);
  if (!g) return;
  const d = JSON.parse(g.dataset.horas);
  const svg = $('svg', g); const tip = $('.tip-graf', g); const cur = $('.cursor', g);
  const W = 680; const P = 48;
  const mover = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const h = Math.max(0, Math.min(23, Math.round(((px - P) / (W - P - 14)) * 23)));
    const xh = P + (h / 23) * (W - P - 14);
    cur.setAttribute('x1', xh); cur.setAttribute('x2', xh); cur.classList.add('ver');
    tip.innerHTML = `<b>${h}:00 – ${h}:59</b>
      <div><i class="l-hoy"></i>Hoy ${h <= horaActual ? `<b>${esc(dinero(d.hh[h]))}</b> <small>acum. ${esc(dinero(d.a[h] ?? 0))}</small>` : '<small>aún no</small>'}</div>
      <div><i class="l-ayer"></i>Ayer <b>${esc(dinero(d.ha[h]))}</b> <small>acum. ${esc(dinero(d.b[h]))}</small></div>`;
    tip.style.left = `${Math.min(Math.max((xh / W) * 100, 14), 84)}%`;
    tip.classList.add('ver');
  };
  svg.addEventListener('pointermove', mover);
  svg.addEventListener('pointerdown', mover);
  svg.addEventListener('pointerleave', () => { tip.classList.remove('ver'); cur.classList.remove('ver'); });
}

/** Dona de formas de pago. */
function donaMetodos(filas) {
  const total = filas.reduce((s, f) => s + f.total, 0);
  if (!(total > 0)) return '<div class="vacio chico">Sin cobros todavía</div>';
  const r = 46; const c = 2 * Math.PI * r;
  let acum = 0;
  const ord = [...filas].sort((x, y) => y.total - x.total);
  const arcos = ord.map((f, i) => {
    const largo = (f.total / total) * c;
    const arco = `<circle cx="60" cy="60" r="${r}" class="arco" style="--i:${i}" stroke="${(METODO[f.metodo] || [])[2] || '#64748b'}"
      stroke-dasharray="${Math.max(largo - (ord.length > 1 ? 2 : 0), 0.5).toFixed(1)} ${c.toFixed(1)}" stroke-dashoffset="${(-acum).toFixed(1)}" transform="rotate(-90 60 60)"/>`;
    acum += largo;
    return arco;
  }).join('');
  return `<div class="dona-cont">
    <svg viewBox="0 0 120 120" class="dona" aria-hidden="true"><circle cx="60" cy="60" r="${r}" class="pista"/>${arcos}
      <text x="60" y="60" text-anchor="middle" class="d-total">${esc(corto(total))}</text><text x="60" y="75" text-anchor="middle" class="d-etq">cobrado</text></svg>
    <ul class="leyenda-dona">${ord.map((f, i) => {
    const [ico, nom, col] = METODO[f.metodo] || ['💰', f.metodo, '#64748b'];
    return `<li style="--c:${col};--i:${i}"><span class="pt"></span><span class="nm">${ico} ${esc(nom)}</span><b>${Math.round((f.total / total) * 100)}%</b><small>${esc(dinero(f.total))}</small></li>`;
  }).join('')}</ul></div>`;
}

/** Barras de los últimos 7 días. */
function barrasSemana(semana) {
  if (!semana.length) return '';
  const max = Math.max(...semana.map((d) => d.ventas), 1);
  return `<div class="semana">${semana.map((d, i) => {
    const dt = new Date(`${d.dia}T12:00:00Z`);
    const hoy = i === semana.length - 1;
    return `<div class="dia-sem ${hoy ? 'hoy' : ''}" title="${esc(`${d.dia}: ${dinero(d.ventas)} · ${d.tickets} tickets`)}">
      <span class="v">${d.ventas ? esc(corto(d.ventas)) : ''}</span>
      <div class="col"><span style="--h:${Math.max((d.ventas / max) * 100, d.ventas ? 4 : 0).toFixed(1)}%;--i:${i}"></span></div>
      <span class="d">${hoy ? 'Hoy' : DIAS[dt.getUTCDay()]}</span></div>`;
  }).join('')}</div>`;
}

function topProductos(top) {
  if (!top.length) return '<div class="vacio chico">Sin ventas todavía</div>';
  const max = Math.max(...top.map((p) => p.ventas), 1);
  const medalla = ['🥇', '🥈', '🥉'];
  return `<div class="top-pro">${top.map((p, i) => `<div class="top-fila" style="--i:${i}">
    <span class="pos">${medalla[i] || `<i>${i + 1}</i>`}</span>
    <div class="info"><div class="nom"><span>${esc(p.nombre)}</span><b>${esc(dinero(p.ventas))}</b></div>
      <div class="barra"><span style="--w:${((p.ventas / max) * 100).toFixed(1)}%"></span></div>
      <small>${esc(numeroFmt(p.cantidad, Number.isInteger(p.cantidad) ? 0 : 2))} ${esc(p.unidad || 'pz')}</small></div></div>`).join('')}</div>`;
}

function cajasVivas(cajas) {
  if (!cajas.length) return '<div class="vacio chico">💤 No hay cajas abiertas</div>';
  return cajas.map((c) => {
    const tot = (c.billetes || 0) + (c.monedas || 0);
    const pb = tot > 0 ? (c.billetes / tot) * 100 : 0;
    return `<a class="caja-viva" href="#/caja">
      <div class="cv-arte" aria-hidden="true"><span class="cv-b">${svgBillete(500)}</span><span class="cv-m">${svgMoneda(10)}</span></div>
      <div class="cv-info"><b>${esc(c.caja)}</b><small>${esc(c.usuario)} · desde ${esc(fecha(c.abierto).slice(11))} · ${c.tickets} tickets</small>
        ${c.billetes !== null && c.billetes !== undefined ? `<div class="cv-reparto"><span style="--p:${pb.toFixed(1)}%"></span></div><small>💵 ${esc(dinero(c.billetes))} · 🪙 ${esc(dinero(c.monedas))}</small>` : ''}</div>
      <div class="num"><b data-contar="${c.efectivo}" data-formato="dinero" data-clave="caja-${esc(c.caja)}">${esc(dinero(c.efectivo))}</b><small>en cajón</small>
        ${c.retiro ? `<span class="badge rojo">💰 Retirar ${esc(corto(c.retiro))}</span>` : ''}</div></a>`;
  }).join('');
}

function confeti() {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const capa = document.createElement('div');
  capa.className = 'confeti';
  const colores = ['#22c55e', '#3b82f6', '#f59e0b', '#ec4899', '#8b5cf6', '#14b8a6'];
  capa.innerHTML = Array.from({ length: 90 }, (_, i) => `<i style="--x:${(Math.random() * 100).toFixed(1)}vw;--d:${(Math.random() * 1.6 + 1.6).toFixed(2)}s;--r:${Math.round(Math.random() * 720 - 360)}deg;--dx:${Math.round(Math.random() * 160 - 80)}px;--t:${(Math.random() * 0.6).toFixed(2)}s;background:${colores[i % colores.length]}"></i>`).join('');
  document.body.appendChild(capa);
  setTimeout(() => capa.remove(), 4200);
}

async function render(cont) {
  let timer = null;
  let reloj = null;
  let vivo = true;
  let primera = true;
  const tic = () => {
    const el = $('.reloj', cont);
    if (el) el.textContent = horaTienda().toISOString().slice(11, 19);
  };
  const pintar = async (inicial) => {
    let d;
    try { d = await api('/inicio'); } catch (e) { if (inicial) throw e; return; }
    if (!vivo) return;
    const k = d.kpis;
    const horaActual = horaTienda().getUTCHours();
    const ayerHastaAhora = d.por_hora_ayer.filter((h) => h.hora <= horaActual).reduce((s, h) => s + h.ventas, 0);
    const vs = ayerHastaAhora > 0 ? Math.round((k.ventas - ayerHastaAhora) / ayerHastaAhora * 100) : null;
    const falta = d.meta > 0 ? Math.max(d.meta - k.ventas, 0) : 0;
    const sem = d.semana || [];
    const [hola, icoHola] = saludo();
    const scroll = window.scrollY;
    cont.innerHTML = `<div class="inicio-vivo ${primera ? 'primera' : ''}">
      <header class="inicio-hero">
        <div class="hero-txt"><p>${icoHola} ${esc(hola)}, ${esc(estado.usuario.nombre.split(' ')[0])}</p><h1>${esc(d.tienda)}</h1>
          <p class="hero-fecha">${esc(fecha(`${d.hoy} 12:00:00`, { hora: false }))} · <span class="reloj">--:--:--</span> · <span class="vivo">● En vivo</span></p></div>
        <div class="acciones-rapidas">
          <button class="btn primary lg" data-ir="venta">🛒 Vender</button>
          ${estado.permisos.includes('gastos') ? '<button class="btn lg" data-a="gasto">🧾 Gasto</button>' : ''}
          ${estado.permisos.includes('productos') ? '<button class="btn lg" data-ir="etiquetas">🏷 Etiquetas</button>' : ''}
          <button class="btn lg" data-a="buscar">🔍 Buscar <kbd>Ctrl K</kbd></button>
        </div>
        <div class="hero-deco" aria-hidden="true"><span class="hd1">${svgBillete(500)}</span><span class="hd2">${svgBillete(200)}</span><span class="hd3">${svgMoneda(10)}</span><span class="hd4">${svgMoneda(5)}</span></div>
      </header>
      <div class="inicio-grid">
        <section class="card meta-card ${d.meta > 0 && k.ventas >= d.meta ? 'lograda' : ''}">
          ${anilloMeta(k.ventas, d.meta)}
          <div>
            <div class="etq">Ventas de hoy</div>
            <div class="grande" data-contar="${k.ventas}" data-formato="dinero" data-clave="ventas-hoy">${esc(dinero(k.ventas))}</div>
            <div class="sub">${vs === null ? 'Ayer a esta hora no había ventas' : `<span class="chip-vs ${vs >= 0 ? 'sube' : 'baja'}">${vs >= 0 ? '▲' : '▼'} ${Math.abs(vs)}%</span> vs. ayer a esta hora`}</div>
            <div class="sub">${d.meta > 0 ? (falta > 0 ? `Faltan <b>${esc(dinero(falta))}</b> para la meta de ${esc(dinero(d.meta))}` : '🎉 ¡Meta del día lograda!') : '<a href="#/config">Ponle una meta diaria</a>'}</div>
          </div>
        </section>
        <div class="kpis mini">
          ${kpi({ icono: '🧾', color: '#3b82f6', etq: 'Tickets', valor: k.tickets, formato: '', clave: 'k-tickets', sub: `Promedio <b>${esc(dinero(k.promedio))}</b>`, valores: sem.length ? sem.map((x) => x.tickets) : null })}
          ${kpi({ icono: '📈', color: '#16a34a', etq: 'Utilidad bruta', valor: k.utilidad, clave: 'k-util', sub: `Margen <b>${numeroFmt(k.margen, 1)}%</b>`, valores: sem.length ? sem.map((x) => x.utilidad) : null })}
          ${kpi({ icono: '💸', color: '#f59e0b', etq: 'Gastos', valor: k.gastos, clave: 'k-gastos', sub: `${k.gastos_n} registrado${k.gastos_n === 1 ? '' : 's'}` })}
          ${kpi({ icono: '💰', color: k.utilidad_neta < 0 ? '#dc2626' : '#8b5cf6', etq: 'Utilidad neta', valor: k.utilidad_neta, clave: 'k-neta', sub: 'Después de gastos', negativo: k.utilidad_neta < 0 })}
        </div>
        <section class="card span-2">
          <div class="card-cab"><h2>Ventas por hora</h2><span class="leyenda"><i class="l-hoy"></i>Hoy acumulado <i class="l-barra"></i>Cada hora <i class="l-ayer"></i>Ayer</span></div>
          ${graficaHoras(d.por_hora, d.por_hora_ayer, horaActual)}
        </section>
        <section class="card">
          <div class="card-cab"><h2>Formas de pago</h2></div>
          ${donaMetodos(d.por_metodo || [])}
        </section>
        <section class="card">
          <div class="card-cab"><h2>Últimos 7 días</h2><b class="muted">${esc(dinero(sem.reduce((s, x) => s + x.ventas, 0)))}</b></div>
          ${barrasSemana(sem)}
        </section>
        <section class="card">
          <div class="card-cab"><h2>Lo más vendido hoy</h2></div>
          ${topProductos(d.top)}
        </section>
        <section class="card">
          <div class="card-cab"><h2>Cajas abiertas</h2><a href="#/caja">Cortes</a></div>
          ${cajasVivas(d.cajas)}
        </section>
        <section class="card span-2">
          <div class="card-cab"><h2>Últimas ventas</h2><a href="#/ventas">Ver todas</a></div>
          ${d.ultimas.length ? `<div class="feed">${d.ultimas.map((v, i) => `<a class="feed-fila ${v.estado === 'cancelada' ? 'cancelada' : ''}" style="--i:${i}" href="#/ventas/${v.id}">
            <span class="ico" style="--c:${(METODO[v.metodo] || [])[2] || '#64748b'}">${(METODO[v.metodo] || ['🧾'])[0]}</span>
            <span class="txt"><b>#${String(v.id).padStart(6, '0')}</b> ${esc(v.cliente || v.cajero)}<small>${esc(v.fecha.slice(11, 16))} · ${esc(v.caja || '')} · ${numeroFmt(v.articulos, Number.isInteger(v.articulos) ? 0 : 1)} art.</small></span>
            <span class="monto">${esc(dinero(v.total))}</span></a>`).join('')}</div>` : '<div class="vacio chico">Aún no hay ventas</div>'}
        </section>
        <section class="card">
          <div class="card-cab"><h2>Avisos</h2>${d.avisos.length ? `<span class="badge ${d.avisos.some((a) => a.nivel === 'alto') ? 'rojo' : 'ambar'}">${d.avisos.length}</span>` : ''}</div>
          ${d.avisos.length ? `<div class="lista-avisos">${d.avisos.map((a, i) => `<button class="aviso nivel-${esc(a.nivel)}" data-aviso="${i}">
            <span class="ico">${esc(a.icono)}</span><span><b>${esc(a.titulo)}</b><small>${esc(a.detalle)}</small></span></button>`).join('')}</div>`
    : '<div class="vacio chico">✅ Todo en orden</div>'}
        </section>
      </div></div>`;
    if (!primera) window.scrollTo(0, scroll);
    primera = false;
    $$('[data-ir]', cont).forEach((b) => b.addEventListener('click', () => ir(b.dataset.ir)));
    $('[data-a="buscar"]', cont)?.addEventListener('click', () => window.dispatchEvent(new Event('pos:paleta')));
    $('[data-a="gasto"]', cont)?.addEventListener('click', async () => {
      const { nuevoGasto } = await import('./gastos.js');
      if (await nuevoGasto()) pintar();
    });
    $$('[data-aviso]', cont).forEach((b) => b.addEventListener('click', () => accionAviso(d.avisos[Number(b.dataset.aviso)])));
    conectarHoras(cont, horaActual);
    tic();
    if (d.meta > 0 && k.ventas >= d.meta && localStorage.getItem('pos_confeti') !== d.hoy) {
      localStorage.setItem('pos_confeti', d.hoy);
      setTimeout(confeti, 600);
    }
  };
  await pintar(true);
  reloj = setInterval(tic, 1000);
  timer = setInterval(() => { if (!document.hidden) pintar().catch(error); }, 30_000);
  return { salir: () => { vivo = false; clearInterval(timer); clearInterval(reloj); } };
}

registrarRuta('inicio', { titulo: 'Inicio', icono: '🏠', grupo: 'Operación', permiso: 'reportes', orden: -1, render });
