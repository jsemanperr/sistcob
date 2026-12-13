// Billetes y monedas: contador táctil para arqueos, billetes recibidos en el cobro y desglose del cambio.
import { estado, $, $$, esc, dinero, r2 } from './core.js';

export function listaDenominaciones() {
  return String(estado.tienda?.denominaciones || '1000,500,200,100,50,20,10,5,2,1,0.5')
    .split(',').map(Number).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => b - a);
}

/** Los billetes mexicanos van de $20 en adelante; lo demás son monedas. */
export const esBillete = (v) => v >= 20;

const fmt = (v) => (v < 1 ? `${Math.round(v * 100)}¢` : `$${v.toLocaleString('es-MX')}`);

/** Botón con el color del billete o moneda. */
export function chipDenominacion(v, { extra = '', atributos = '' } = {}) {
  const clase = esBillete(v) ? `billete b${String(v).replace('.', '_')}` : 'moneda';
  return `<button type="button" class="denom ${clase}" data-den="${v}" ${atributos}><span>${esc(fmt(v))}</span>${extra}</button>`;
}

/** Desglose del cambio con las denominaciones disponibles (algoritmo voraz en centavos). */
export function desglose(monto, denoms = listaDenominaciones()) {
  let resta = Math.round(r2(monto) * 100);
  const res = [];
  for (const d of denoms) {
    const c = Math.round(d * 100);
    const n = Math.floor(resta / c);
    if (n > 0) { res.push({ valor: d, n }); resta -= n * c; }
  }
  return { piezas: res, sobra: resta / 100 };
}

export function desgloseHtml(monto) {
  if (!(monto > 0)) return '';
  const { piezas, sobra } = desglose(monto);
  return `<div class="desglose">${piezas.map((p) => `<span class="pieza ${esBillete(p.valor) ? 'billete' : 'moneda'} b${String(p.valor).replace('.', '_')}">${p.n} × ${esc(fmt(p.valor))}</span>`).join('')}
    ${sobra > 0 ? `<span class="muted">+ ${esc(dinero(sobra))} en centavos</span>` : ''}</div>`;
}

/**
 * Contador de billetes y monedas con botones +/−.
 * Devuelve { html, conectar(raiz, alCambiar) }; conectar regresa { total(), valores() }.
 */
export function contador({ id = 'conteo', inicial = {} } = {}) {
  const denoms = listaDenominaciones();
  const html = `<div class="contador-den" id="${esc(id)}">
    ${denoms.map((d) => `<div class="fila-den">
      ${chipDenominacion(d, { atributos: 'tabindex="-1"' })}
      <button type="button" class="btn sm ghost menos" data-menos="${d}" aria-label="Quitar uno">−</button>
      <input data-cant="${d}" inputmode="numeric" value="${Number(inicial[d]) || ''}" placeholder="0" aria-label="Cantidad de ${esc(fmt(d))}">
      <button type="button" class="btn sm ghost mas" data-mas="${d}" aria-label="Agregar uno">+</button>
      <span class="sub-den" data-sub="${d}"></span></div>`).join('')}
    <div class="total-den"><span>Total contado</span><b data-total>$0.00</b></div></div>`;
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
      });
      caja.addEventListener('input', pintar);
      pintar();
      return { total, valores };
    },
  };
}
