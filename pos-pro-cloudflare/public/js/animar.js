// Animaciones de números: cualquier elemento con data-contar="1234.5" cuenta desde 0 (o desde su valor anterior
// si tiene data-clave) hasta el valor. data-formato: dinero | pct | dec1 | (entero por omisión).
import { dinero } from './core.js';

const previos = new Map();
const quieto = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const fmt = (v, f) => {
  if (f === 'dinero') return dinero(v);
  if (f === 'pct') return `${Math.round(v)}%`;
  if (f === 'dec1') return v.toLocaleString('es-MX', { maximumFractionDigits: 1 });
  return Math.round(v).toLocaleString('es-MX');
};

function animar(el) {
  if (el.dataset.contado) return;
  el.dataset.contado = '1';
  const fin = Number(el.dataset.contar);
  if (!Number.isFinite(fin)) return;
  const formato = el.dataset.formato || '';
  const clave = el.dataset.clave;
  const ini = clave && previos.has(clave) ? previos.get(clave) : 0;
  if (clave) previos.set(clave, fin);
  if (quieto() || ini === fin) { el.textContent = fmt(fin, formato); return; }
  const dur = Math.min(1400, 500 + Math.log10(Math.abs(fin - ini) + 1) * 180);
  const t0 = performance.now();
  const paso = (t) => {
    const p = Math.min((t - t0) / dur, 1);
    const e = 1 - (1 - p) ** 4; // desacelera al final
    el.textContent = fmt(ini + (fin - ini) * e, formato);
    if (p < 1 && el.isConnected) requestAnimationFrame(paso);
    else el.textContent = fmt(fin, formato);
    if (p >= 1 && ini !== fin && clave) { el.classList.remove('cambio-num'); void el.offsetWidth; el.classList.add('cambio-num'); }
  };
  requestAnimationFrame(paso);
}

export function animarNumeros(raiz = document) {
  raiz.querySelectorAll?.('[data-contar]:not([data-contado])').forEach(animar);
}

// Todo lo que se pinta en la página se anima solo.
new MutationObserver((cambios) => {
  for (const c of cambios) for (const n of c.addedNodes) if (n.nodeType === 1) {
    if (n.matches?.('[data-contar]')) animar(n);
    animarNumeros(n);
  }
}).observe(document.documentElement, { childList: true, subtree: true });
