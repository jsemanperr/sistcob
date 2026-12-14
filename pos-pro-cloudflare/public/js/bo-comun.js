// Utilidades compartidas por las pantallas de back-office (catálogo, inventario, reportes, administración).
import { api, html, esc, dinero, cantidad, debounce, error, toast, $, $$ } from './core.js';

/** Devuelve la raíz (.modal) del modal abierto más reciente. */
export const modalAbierto = () => $$('.modal-fondo').at(-1)?.firstElementChild || null;

/** Lee un número de un input (admite comas de miles). Devuelve null si está vacío o es inválido. */
export function leerNumero(v) {
  const s = String(v ?? '').trim().replace(/,/gu, '');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Pestañas simples. lista: [{id, texto}] */
export function pestanas(lista, activa) {
  return html`<div class="tabs" role="tablist">${lista.map((t) => html`<button type="button" role="tab" data-tab="${t.id}"
    class="${t.id === activa ? 'activo' : ''}" aria-selected="${String(t.id === activa)}">${t.texto}</button>`)}</div>`;
}

/** Cambia el hash sin volver a pintar la pantalla (para recordar la pestaña). */
export function fijarHash(ruta) {
  const h = `#/${ruta}`;
  if (location.hash !== h) history.replaceState(null, '', h);
}

/**
 * Pinta controles de paginación en `cont`. Si no se conoce el total, usa `n` (filas recibidas) para saber si hay más.
 * alCambiar(nuevoOffset)
 */
export function paginacion(cont, { offset, limit, total = null, n = 0 }, alCambiar) {
  const hayMas = total !== null ? offset + limit < total : n >= limit;
  if (!offset && !hayMas) { cont.innerHTML = total ? `<div class="paginacion">${esc(total.toLocaleString('es-MX'))} registros</div>` : ''; return; }
  const fin = offset + n;
  const texto = total !== null
    ? `${(offset + 1).toLocaleString('es-MX')}–${fin.toLocaleString('es-MX')} de ${total.toLocaleString('es-MX')}`
    : `${(offset + 1).toLocaleString('es-MX')}–${fin.toLocaleString('es-MX')}`;
  cont.innerHTML = `<div class="paginacion"><span>${esc(texto)}</span>
    <button type="button" class="btn sm" data-pag="prev" ${offset <= 0 ? 'disabled' : ''}>‹ Anterior</button>
    <button type="button" class="btn sm" data-pag="next" ${hayMas ? '' : 'disabled'}>Siguiente ›</button></div>`;
  $('[data-pag=prev]', cont).addEventListener('click', () => alCambiar(Math.max(offset - limit, 0)));
  $('[data-pag=next]', cont).addEventListener('click', () => alCambiar(offset + limit));
}

/** Badge de existencia según mínimo. */
export function badgeStock(p) {
  if (!p.inventariable) return '<span class="badge" title="No se lleva inventario">No inventariable</span>';
  const txt = cantidad(p.stock, p.unidad);
  if (p.stock <= 0) return `<span class="badge rojo" title="Agotado">${esc(txt)}</span>`;
  if (p.stock <= p.stock_min) return `<span class="badge ambar" title="Por debajo del mínimo (${esc(p.stock_min)})">${esc(txt)}</span>`;
  return `<span class="badge verde">${esc(txt)}</span>`;
}

/**
 * Buscador de productos con lista desplegable. Enter elige el resaltado (o el primero / coincidencia exacta de código).
 * Devuelve { input, limpiar(), enfocar() }.
 */
export function buscadorProducto(cont, { alElegir, placeholder = 'Buscar producto por nombre, código o SKU…' } = {}) {
  cont.classList.add('bo-buscador');
  cont.innerHTML = `<input type="search" autocomplete="off" placeholder="${esc(placeholder)}" aria-label="Buscar producto">
    <div class="bo-sugerencias oculto" role="listbox"></div>`;
  const input = $('input', cont);
  const lista = $('.bo-sugerencias', cont);
  let resultados = [];
  let sel = 0;
  let consulta = 0;

  const pintar = () => {
    if (!input.value.trim()) { lista.classList.add('oculto'); return; }
    lista.classList.remove('oculto');
    if (!resultados.length) { lista.innerHTML = '<div class="bo-sug-vacio">Sin coincidencias</div>'; return; }
    lista.innerHTML = resultados.map((p, i) => html`<button type="button" role="option" data-i="${i}" class="${i === sel ? 'activo' : ''}">
      <span class="bo-sug-nombre">${p.emoji || '📦'} ${p.nombre}<small>${p.codigo || p.sku || ''}</small></span>
      <span class="bo-sug-dato">${dinero(p.precio)}<small>Exist.: ${p.inventariable ? cantidad(p.stock, p.unidad) : '—'}</small></span></button>`).join('');
  };
  const buscar = async () => {
    const q = input.value.trim();
    const n = ++consulta;
    if (!q) { resultados = []; pintar(); return resultados; }
    try {
      const r = await api('/productos', { query: { q, limit: 10 } });
      if (n !== consulta) return resultados;
      resultados = r.productos;
      sel = 0;
      pintar();
    } catch (e) { error(e); }
    return resultados;
  };
  const buscarDiferido = debounce(buscar, 220);
  const elegir = (p) => {
    if (!p) return;
    input.value = '';
    resultados = [];
    lista.classList.add('oculto');
    alElegir(p);
  };
  input.addEventListener('input', buscarDiferido);
  input.addEventListener('keydown', async (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!resultados.length) return;
      sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + resultados.length) % resultados.length;
      pintar();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      // Con lector de código de barras el Enter llega antes del debounce: busca de inmediato.
      const res = await buscar();
      const exacto = res.find((p) => p.codigo === q || (p.sku && p.sku.toLowerCase() === q.toLowerCase()) || p.plu === q);
      if (exacto) elegir(exacto);
      else if (res.length) elegir(res[Math.min(sel, res.length - 1)]);
      else toast('No se encontró el producto', 'aviso');
    } else if (e.key === 'Escape' && !lista.classList.contains('oculto')) {
      e.stopPropagation();
      lista.classList.add('oculto');
    }
  });
  lista.addEventListener('mousedown', (e) => e.preventDefault());
  lista.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (b) elegir(resultados[Number(b.dataset.i)]);
  });
  input.addEventListener('blur', () => setTimeout(() => lista.classList.add('oculto'), 120));
  input.addEventListener('focus', () => { if (resultados.length) pintar(); });
  return { input, limpiar: () => { input.value = ''; resultados = []; pintar(); }, enfocar: () => input.focus() };
}

// ---------------- CSV ----------------
/** Parsea CSV (comillas, separador , o ;, BOM, saltos CRLF). Devuelve arreglo de filas (arreglos de texto). */
export function parsearCsv(texto) {
  let s = String(texto || '');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  // Detecta el separador en la primera línea (fuera de comillas).
  let comas = 0; let pyc = 0; let enComillas = false;
  for (const c of s) {
    if (c === '"') enComillas = !enComillas;
    else if (!enComillas && (c === '\n' || c === '\r')) break;
    else if (!enComillas && c === ',') comas++;
    else if (!enComillas && c === ';') pyc++;
  }
  const sep = pyc > comas ? ';' : ',';
  const filas = [];
  let fila = []; let campo = ''; enComillas = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (enComillas) {
      if (c === '"') {
        if (s[i + 1] === '"') { campo += '"'; i++; } else enComillas = false;
      } else campo += c;
    } else if (c === '"') enComillas = true;
    else if (c === sep) { fila.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      fila.push(campo); campo = '';
      if (fila.some((x) => x.trim() !== '')) filas.push(fila);
      fila = [];
    } else campo += c;
  }
  fila.push(campo);
  if (fila.some((x) => x.trim() !== '')) filas.push(fila);
  return filas;
}

/** Genera CSV con BOM (para que Excel respete acentos). */
export function aCsv(filas) {
  const celda = (v) => {
    const t = String(v ?? '');
    return /[",;\n\r]/u.test(t) ? `"${t.replaceAll('"', '""')}"` : t;
  };
  return `﻿${filas.map((f) => f.map(celda).join(',')).join('\r\n')}`;
}

export function descargarTexto(nombre, contenido, tipo = 'text/csv;charset=utf-8') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([contenido], { type: tipo }));
  a.download = nombre;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export async function copiarTexto(t) {
  try {
    await navigator.clipboard.writeText(t);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = t;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast('Copiado al portapapeles');
}

/** Quita acentos y pasa a minúsculas (para encabezados de CSV). */
export const normalizar = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/gu, '').trim().toLowerCase();

/** Valida un color #rrggbb (para usarlo en estilos en línea). */
export const colorSeguro = (c, defecto = '#2563eb') => (/^#[0-9a-f]{6}$/iu.test(c || '') ? c : defecto);
