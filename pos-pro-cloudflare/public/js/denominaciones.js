// Billetes y monedas: contador táctil para arqueos, billetes recibidos en el cobro, cambio inteligente
// (con lo que de verdad hay en el cajón) y la vista del cajón en vivo.
import { estado, $, $$, esc, dinero, r2 } from './core.js';
import { svgDinero } from './arte-dinero.js';

export function listaDenominaciones() {
  return String(estado.tienda?.denominaciones || '1000,500,200,100,50,20,10,5,2,1,0.5')
    .split(',').map(Number).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => b - a);
}

/** Los billetes mexicanos van de $20 en adelante; lo demás son monedas. */
export const esBillete = (v) => Number(v) >= 20;

export const fmtDen = (v) => (Number(v) < 1 ? `${Math.round(Number(v) * 100)}¢` : `$${Number(v).toLocaleString('es-MX')}`);
const clase = (v) => String(Number(v)).replace('.', '_');
const cent = (v) => Math.round(Number(v) * 100);
const nombrePieza = (v, n) => `${esBillete(v) ? (n === 1 ? 'billete' : 'billetes') : (n === 1 ? 'moneda' : 'monedas')} de ${fmtDen(v)}`;

/** Botón con la ilustración del billete o moneda. */
export function chipDenominacion(v, { extra = '', atributos = '' } = {}) {
  const tipo = esBillete(v) ? `billete b${clase(v)}` : `moneda m${clase(v)}`;
  return `<button type="button" class="denom ${tipo}" data-den="${v}" aria-label="${esc(fmtDen(v))}" ${atributos}>${svgDinero(v)}${extra}</button>`;
}

/** Pieza del desglose: dibujo + cantidad. `--i` escalona la animación de entrada. */
export function piezaHtml(valor, n, { extraClase = '', i = 0 } = {}) {
  const tipo = esBillete(valor) ? `billete b${clase(valor)}` : `moneda m${clase(valor)}`;
  return `<span class="pieza ${tipo} ${extraClase}" style="--i:${i}" title="${esc(`${n} ${nombrePieza(valor, n)}`)}">${svgDinero(valor)}<b>${n > 1 ? `${n}×` : ''}</b></span>`;
}

/** Solo el dibujo de una denominación (para tablas). */
export const miniDinero = (valor) => `<span class="mini-dinero ${esBillete(valor) ? 'billete' : 'moneda'}" title="${esc(fmtDen(valor))}">${svgDinero(valor)}</span>`;

/** Desglose voraz sin límite (en centavos). */
function desgloseLibre(monto, denoms) {
  let resta = cent(r2(monto));
  const piezas = [];
  for (const d of denoms) {
    const n = Math.floor(resta / cent(d));
    if (n > 0) { piezas.push({ valor: d, n }); resta -= n * cent(d); }
  }
  return { piezas, sobra: resta / 100, exacto: true };
}

/**
 * Desglose del cambio. Sin `disponible` es el voraz de siempre. Con `disponible` ({ "500": 2, … })
 * busca una combinación que sí se pueda dar con lo que hay en el cajón; si no existe, dice qué falta.
 */
export function desglose(monto, denoms = listaDenominaciones(), disponible = null) {
  if (!disponible) return desgloseLibre(monto, denoms);
  const objetivo = cent(r2(monto));
  if (objetivo <= 0) return { piezas: [], sobra: 0, exacto: true };
  const ds = denoms.map((d) => ({ d, c: cent(d), max: Math.max(Math.floor(Number(disponible[String(d)]) || 0), 0) }));
  const resto = ds.map((_, i) => ds.slice(i).reduce((s, x) => s + x.c * x.max, 0));
  const usado = new Array(ds.length).fill(0);
  let pasos = 0;
  let hallado = null;
  const buscar = (i, falta) => {
    if (falta === 0) { hallado = [...usado]; return true; }
    if (i >= ds.length || falta > resto[i] || ++pasos > 4000) return false;
    for (let n = Math.min(Math.floor(falta / ds[i].c), ds[i].max); n >= 0; n -= 1) {
      usado[i] = n;
      if (buscar(i + 1, falta - n * ds[i].c)) return true;
    }
    usado[i] = 0;
    return false;
  };
  buscar(0, objetivo);
  if (hallado) return { piezas: hallado.map((n, i) => ({ valor: ds[i].d, n })).filter((p) => p.n > 0), sobra: 0, exacto: true };
  const libre = desgloseLibre(monto, denoms);
  const faltan = libre.piezas.filter((p) => p.n > (Number(disponible[String(p.valor)]) || 0))
    .map((p) => ({ valor: p.valor, n: p.n - (Number(disponible[String(p.valor)]) || 0) }));
  return { ...libre, exacto: false, faltan };
}

/** Convierte [{valor, n}] en { "valor": n } para enviarlo al servidor. */
export const aObjeto = (piezas) => Object.fromEntries(piezas.filter((p) => p.n > 0).map((p) => [String(p.valor), p.n]));

export function desgloseHtml(monto, { disponible = null } = {}) {
  if (!(monto > 0)) return '';
  const r = desglose(monto, listaDenominaciones(), disponible);
  const piezas = r.piezas.reduce((s, p) => s + p.n, 0);
  return `<div class="desglose">${r.piezas.map((p, i) => piezaHtml(p.valor, p.n, { i })).join('')}
    ${r.sobra > 0 ? `<span class="muted">+ ${esc(dinero(r.sobra))} en centavos</span>` : ''}
    ${piezas > 1 ? `<span class="n-piezas">${piezas} piezas</span>` : ''}</div>
    ${disponible && !r.exacto ? `<div class="aviso-cambio">⚠️ No alcanza el cambio exacto con lo que hay en el cajón${r.faltan?.length ? `: faltan ${esc(r.faltan.map((f) => `${f.n} ${nombrePieza(f.valor, f.n)}`).join(', '))}` : ''}. Pide monedas o redondea.</div>` : ''}`;
}

/** Totales de un conteo { valor: n }. */
export function resumenConteo(v) {
  let billetes = 0; let monedas = 0; let nb = 0; let nm = 0;
  for (const [d, n] of Object.entries(v || {})) {
    if (esBillete(d)) { billetes += Number(d) * n; nb += n; } else { monedas += Number(d) * n; nm += n; }
  }
  return { billetes: r2(billetes), monedas: r2(monedas), nb, nm, total: r2(billetes + monedas) };
}

/**
 * Contador de billetes y monedas con botones +/−.
 * `esperado` ({ valor: n }) muestra junto a cada fila cuántas piezas debería haber y la diferencia.
 * Devuelve { html, conectar(raiz, alCambiar) }; conectar regresa { total(), valores(), poner(obj) }.
 */
export function contador({ id = 'conteo', inicial = {}, esperado = null } = {}) {
  const denoms = listaDenominaciones();
  const extras = Object.keys(esperado || {}).map(Number).filter((d) => !denoms.includes(d));
  const lista = [...denoms, ...extras].sort((a, b) => b - a);
  const fila = (d) => `<div class="fila-den${esperado ? ' con-esperado' : ''}">
      ${chipDenominacion(d, { atributos: 'tabindex="-1"' })}
      <button type="button" class="btn sm ghost menos" data-menos="${d}" aria-label="Quitar uno">−</button>
      <input data-cant="${d}" inputmode="numeric" value="${Number(inicial[d]) || ''}" placeholder="0" aria-label="Cantidad de ${esc(fmtDen(d))}">
      <button type="button" class="btn sm ghost mas" data-mas="${d}" aria-label="Agregar uno">+</button>
      <span class="sub-den" data-sub="${d}"></span>
      ${esperado ? `<span class="esp-den" data-esp="${d}" title="Lo que el sistema calcula que hay">${Number(esperado[String(d)]) || 0}</span>` : ''}</div>`;
  const html = `<div class="contador-den" id="${esc(id)}">
    ${esperado ? '<div class="cab-den"><span>Pieza</span><span></span><span>Contadas</span><span></span><span>Importe</span><span>Debería</span></div>' : ''}
    <div class="grupo-den"><div class="tit-den">💵 Billetes</div>${lista.filter(esBillete).map(fila).join('')}</div>
    <div class="grupo-den"><div class="tit-den">🪙 Monedas</div>${lista.filter((d) => !esBillete(d)).map(fila).join('')}</div>
    <div class="total-den"><div class="partes-den"><span>Billetes <b data-tb>$0.00</b> <small data-nb></small></span><span>Monedas <b data-tm>$0.00</b> <small data-nm></small></span></div>
      <div><span>Total contado</span> <b data-total>$0.00</b></div></div></div>`;
  return {
    html,
    conectar(raiz, alCambiar = () => {}) {
      const caja = $(`#${id}`, raiz);
      const valores = () => {
        const v = {};
        $$('[data-cant]', caja).forEach((i) => { const n = Math.max(Math.floor(Number(i.value) || 0), 0); if (n) v[i.dataset.cant] = n; });
        return v;
      };
      const total = () => r2(Object.entries(valores()).reduce((s, [d, n]) => s + Number(d) * n, 0));
      const pintar = () => {
        const v = valores();
        $$('[data-sub]', caja).forEach((s) => { const n = v[s.dataset.sub] || 0; s.textContent = n ? dinero(n * Number(s.dataset.sub)) : ''; });
        if (esperado) {
          $$('[data-esp]', caja).forEach((s) => {
            const e = Number(esperado[s.dataset.esp]) || 0;
            const n = v[s.dataset.esp] || 0;
            const tocado = $(`[data-cant="${s.dataset.esp}"]`, caja).value !== '';
            const dif = n - e;
            s.className = `esp-den ${!tocado && !e ? '' : !tocado ? 'pend' : dif === 0 ? 'ok' : dif > 0 ? 'mas' : 'menos'}`;
            s.textContent = tocado && dif !== 0 ? `${e} (${dif > 0 ? '+' : ''}${dif})` : tocado && e ? `${e} ✓` : String(e);
          });
        }
        const r = resumenConteo(v);
        $('[data-tb]', caja).textContent = dinero(r.billetes);
        $('[data-tm]', caja).textContent = dinero(r.monedas);
        $('[data-nb]', caja).textContent = r.nb ? `${r.nb} pz` : '';
        $('[data-nm]', caja).textContent = r.nm ? `${r.nm} pz` : '';
        $('[data-total]', caja).textContent = dinero(total());
        alCambiar(total(), v);
      };
      const sumar = (d, delta) => {
        const i = $(`[data-cant="${d}"]`, caja);
        i.value = String(Math.max((Number(i.value) || 0) + delta, 0) || '');
        pintar();
      };
      caja.addEventListener('click', (e) => {
        const b = e.target.closest('[data-mas],[data-menos],[data-den]');
        if (!b) return;
        if (b.dataset.menos) sumar(b.dataset.menos, -1);
        else sumar(b.dataset.mas || b.dataset.den, 1);
        const chip = $(`[data-den="${b.dataset.menos || b.dataset.mas || b.dataset.den}"]`, caja);
        if (chip) { chip.classList.remove('golpe'); void chip.offsetWidth; chip.classList.add('golpe'); }
      });
      caja.addEventListener('input', pintar);
      // Flechas arriba/abajo en una casilla suman o restan una pieza.
      caja.addEventListener('keydown', (e) => {
        const i = e.target.closest('[data-cant]');
        if (!i || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
        e.preventDefault();
        sumar(i.dataset.cant, e.key === 'ArrowUp' ? 1 : -1);
      });
      const poner = (obj) => { $$('[data-cant]', caja).forEach((i) => { i.value = Number(obj?.[i.dataset.cant]) ? String(obj[i.dataset.cant]) : ''; }); pintar(); };
      pintar();
      return { total, valores, poner };
    },
  };
}

const precisionTxt = (p) => (p >= 90 ? ['alta', 'verde'] : p >= 50 ? ['media', 'ambar'] : ['baja', 'rojo']);

/** Vista del cajón en vivo: una columna por denominación con sus piezas, totales y avisos. */
export function cajonHtml(cajon, { compacto = false } = {}) {
  if (!cajon) return '';
  const denoms = [...new Set([...listaDenominaciones(), ...Object.keys(cajon.piezas || {}).map(Number)])].sort((a, b) => b - a);
  const max = Math.max(1, ...Object.values(cajon.piezas || {}));
  // Cada columna es una pila de billetes o monedas: más piezas, pila más alta (máximo 9 capas dibujadas).
  const col = (d, k) => {
    const n = Number(cajon.piezas?.[String(d)]) || 0;
    const poco = (cajon.poco_cambio || []).some((p) => p.valor === d);
    const capas = n ? Math.max(1, Math.min(9, Math.round((n / max) * 9))) : 0;
    const pila = Array.from({ length: capas }, (_, i) => `<span class="capa ${i === capas - 1 ? 'tope' : ''}" style="--i:${i};--k:${k}">${svgDinero(d)}</span>`).join('');
    return `<div class="col-cajon ${n ? '' : 'vacia'} ${poco ? 'poca' : ''} ${esBillete(d) ? 'de-billete' : 'de-moneda'}" title="${esc(`${n} ${nombrePieza(d, n)} = ${dinero(n * d)}`)}">
      <div class="n-cajon" data-contar="${n}">${n}</div>
      <div class="pila-cajon">${pila || `<span class="hueco">${svgDinero(d)}</span>`}</div>
      <div class="den-cajon">${esc(fmtDen(d))}</div>
      ${compacto ? '' : `<div class="imp-cajon">${n ? esc(dinero(n * d)) : '—'}</div>`}</div>`;
  };
  const [pTxt, pCls] = precisionTxt(cajon.precision ?? 100);
  return `<div class="cajon">
    <div class="cajon-cols" style="--n:${denoms.length}">${denoms.map(col).join('')}</div>
    <div class="cajon-reparto" title="Billetes contra monedas"><span class="r-billetes" style="--p:${cajon.total > 0 ? (cajon.billetes / cajon.total) * 100 : 0}%"></span></div>
    <div class="cajon-pie">
      <span>💵 Billetes <b data-contar="${cajon.billetes}" data-formato="dinero">${esc(dinero(cajon.billetes))}</b> <small>${cajon.n_billetes} pz</small></span>
      <span>🪙 Monedas <b data-contar="${cajon.monedas}" data-formato="dinero">${esc(dinero(cajon.monedas))}</b> <small>${cajon.n_monedas} pz</small></span>
      <span class="badge ${pCls}" title="Qué tanto del efectivo se registró pieza por pieza (fondo contado, billetes tocados al cobrar, retiros contados)">Precisión ${pTxt} · ${cajon.precision}%</span>
    </div>
    ${cajon.poco_cambio?.length ? `<div class="aviso-cambio">🪙 Poco cambio: ${cajon.poco_cambio.map((p) => `<b>${esc(fmtDen(p.valor))}</b> (${p.n})`).join(' · ')}</div>` : ''}
    ${cajon.ajuste < 0 ? `<div class="aviso-cambio">🔎 Hay ${esc(dinero(Math.abs(cajon.ajuste)))} que salieron en piezas que no cuadran con lo registrado. Cuenta el cajón para afinar.</div>` : ''}
  </div>`;
}

/** Tabla del arqueo por denominación (contado vs. lo que el sistema estimaba). */
export function arqueoHtml(arqueo) {
  if (!arqueo?.length) return '';
  return `<div class="tabla-cont"><table class="tabla arqueo-den"><thead><tr><th>Pieza</th><th class="num">Contadas</th><th class="num">Estimadas</th><th class="num">Diferencia</th><th class="num">Importe</th></tr></thead><tbody>
    ${arqueo.map((f) => `<tr><td>${miniDinero(f.valor)}</td><td class="num">${f.contado}</td><td class="num">${f.estimado}</td>
      <td class="num">${f.diferencia ? `<span class="badge ${f.diferencia > 0 ? 'azul' : 'rojo'}">${f.diferencia > 0 ? '+' : ''}${f.diferencia}</span>` : '<span class="badge verde">✓</span>'}</td>
      <td class="num">${esc(dinero(f.contado * f.valor))}</td></tr>`).join('')}</tbody></table></div>`;
}
