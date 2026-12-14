// Gastos del negocio: registro, por categoría y su efecto en la utilidad neta.
import {
  api, esc, dinero, numeroFmt, hoyLocal, estado, registrarRuta, encabezado, tabla, formulario, confirmar, toast, error, $, $$,
} from './core.js';

const METODOS = [['efectivo', '💵 Efectivo'], ['tarjeta', '💳 Tarjeta'], ['transferencia', '🏦 Transferencia'], ['otro', 'Otro']];
const RANGOS = [['hoy', 'Hoy'], ['7d', '7 días'], ['mes', 'Este mes'], ['mesant', 'Mes pasado']];
const categorias = () => String(estado.tienda.categorias_gasto || 'Otros').split(',').map((x) => x.trim()).filter(Boolean);

function rango(id) {
  const hoy = hoyLocal();
  if (id === 'hoy') return { desde: hoy, hasta: hoy };
  if (id === '7d') return { desde: hoyLocal(-6), hasta: hoy };
  if (id === 'mesant') {
    const [y, m] = hoy.split('-').map(Number);
    return { desde: new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10), hasta: new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10) };
  }
  return { desde: `${hoy.slice(0, 8)}01`, hasta: hoy };
}

/** Formulario para registrar un gasto. Devuelve el gasto creado o null. */
export async function nuevoGasto() {
  const puedeCaja = estado.permisos.includes('turno');
  return formulario({
    titulo: '🧾 Registrar gasto', textoOk: 'Guardar gasto', ancho: 520,
    campos: [
      { nombre: 'monto', etiqueta: 'Monto', tipo: 'number', requerido: true, autofocus: true, placeholder: '0.00' },
      { nombre: 'categoria', etiqueta: 'Categoría', tipo: 'select', opciones: categorias().map((c) => ({ valor: c, texto: c })), valor: categorias().at(-1) },
      { nombre: 'concepto', etiqueta: 'Concepto', requerido: true, ancho: 'completo', placeholder: 'Ej. Recibo de luz de noviembre' },
      { nombre: 'metodo', etiqueta: 'Se pagó con', tipo: 'select', opciones: METODOS.map(([valor, texto]) => ({ valor, texto })), valor: 'efectivo' },
      ...(puedeCaja ? [{ nombre: 'de_caja', etiqueta: `Salió del efectivo de la ${estado.caja}`, tipo: 'checkbox', ayuda: 'Se descuenta del cajón para que el corte cuadre.', ancho: 'completo' }] : []),
      { nombre: 'notas', etiqueta: 'Notas (opcional)', tipo: 'textarea', ancho: 'completo' },
    ],
    enviar: async (d) => {
      if (!(d.monto > 0)) throw new Error('El monto debe ser mayor a 0');
      if (d.de_caja && d.metodo !== 'efectivo') throw new Error('Solo un gasto en efectivo puede salir de la caja');
      const g = await api('/gastos', { method: 'POST', body: { ...d, caja: estado.caja } });
      toast(`Gasto de ${dinero(g.monto)} registrado${g.de_caja ? ' y descontado de la caja' : ''}`);
      window.dispatchEvent(new Event('pos:avisos-cambiaron'));
      return g;
    },
  });
}

registrarRuta('gastos', {
  titulo: 'Gastos', icono: '🧾', grupo: 'Análisis', permiso: 'gastos',
  render: async (cont) => {
    let r = { id: 'mes', ...rango('mes') };
    cont.innerHTML = `${encabezado('Gastos', '<button class="btn" id="g-csv">⬇️ CSV</button><button class="btn primary" id="g-nuevo">＋ Registrar gasto</button>')}
      <div class="toolbar"><div class="bo-chips">${RANGOS.map(([id, t]) => `<button class="chip" data-r="${id}">${esc(t)}</button>`).join('')}</div></div>
      <div id="g-cuerpo"><div class="esqueleto alto"></div></div>`;
    let datos = null;
    const cargar = async () => {
      $$('[data-r]', cont).forEach((b) => b.classList.toggle('activo', b.dataset.r === r.id));
      const [g, rep] = await Promise.all([
        api('/gastos', { query: { desde: r.desde, hasta: r.hasta } }),
        estado.permisos.includes('reportes') ? api('/reportes/dashboard', { query: { desde: r.desde, hasta: r.hasta } }).catch(() => null) : null,
      ]);
      datos = g;
      const max = Math.max(...g.por_categoria.map((c) => c.total), 1);
      const k = rep?.kpis;
      $('#g-cuerpo', cont).innerHTML = `
        <div class="kpis">
          <div class="kpi"><div class="etq">Gastos</div><div class="val">${esc(dinero(g.total))}</div><div class="sub">${g.n} registro${g.n === 1 ? '' : 's'}</div></div>
          ${k ? `<div class="kpi"><div class="etq">Utilidad bruta</div><div class="val">${esc(dinero(k.utilidad))}</div><div class="sub">Ventas ${esc(dinero(k.ventas))}</div></div>
          <div class="kpi"><div class="etq">Utilidad neta</div><div class="val ${k.utilidad_neta < 0 ? 'negativo' : ''}">${esc(dinero(k.utilidad_neta))}</div><div class="sub">${k.ventas ? `${numeroFmt(k.utilidad_neta / k.ventas * 100, 1)}% de las ventas` : '—'}</div></div>` : ''}
          <div class="kpi"><div class="etq">Gasto mayor</div><div class="val">${esc(g.por_categoria[0]?.categoria || '—')}</div><div class="sub">${g.por_categoria[0] ? esc(dinero(g.por_categoria[0].total)) : ''}</div></div>
        </div>
        <div class="grid-gastos">
          <section class="card"><h2>Por categoría</h2>${g.por_categoria.length ? `<div class="barras-h">${g.por_categoria.map((c) => `<div class="fila">
            <span class="bo-etq">${esc(c.categoria)}</span><div class="barra"><i style="width:${(c.total / max * 100).toFixed(1)}%"></i></div><span class="num">${esc(dinero(c.total))}</span></div>`).join('')}</div>` : '<div class="vacio chico">Sin gastos en este periodo</div>'}</section>
          <section>${tabla([
    { titulo: 'Fecha', valor: (x) => `<span class="nowrap">${esc(x.fecha_local.slice(8, 10))}/${esc(x.fecha_local.slice(5, 7))} ${esc(x.fecha_local.slice(11, 16))}</span>` },
    { titulo: 'Categoría', valor: (x) => `<span class="badge">${esc(x.categoria)}</span>` },
    { titulo: 'Concepto', valor: (x) => `${esc(x.concepto)}${x.notas ? `<br><small class="muted">${esc(x.notas)}</small>` : ''}` },
    { titulo: 'Pago', valor: (x) => `${esc(METODOS.find((m) => m[0] === x.metodo)?.[1] || x.metodo)}${x.de_caja ? ` <span class="badge ambar">${esc(x.caja || 'caja')}</span>` : ''}${x.origen === 'telegram' ? ' <span class="badge azul">Telegram</span>' : ''}` },
    { titulo: 'Registró', valor: (x) => esc(x.usuario || '') },
    { titulo: 'Monto', clase: 'num', valor: (x) => (x.cancelado ? `<s class="muted">${esc(dinero(x.monto))}</s> <span class="badge rojo">cancelado</span>` : `<b>${esc(dinero(x.monto))}</b>`) },
    { titulo: '', valor: (x) => (x.cancelado ? '' : `<button class="btn sm ghost" data-cancelar="${x.id}" title="Cancelar gasto">✕</button>`) },
  ], g.gastos, { vacio: 'No hay gastos en este periodo. Registra renta, luz, sueldos o lo que pagues para ver tu utilidad real.' })}</section>
        </div>`;
      $$('[data-cancelar]', cont).forEach((b) => b.addEventListener('click', async () => {
        const x = g.gastos.find((y) => y.id === Number(b.dataset.cancelar));
        if (!(await confirmar(`¿Cancelar el gasto «${x.concepto}» de ${dinero(x.monto)}?${x.de_caja ? ' Si la caja sigue abierta, el dinero regresa al cajón.' : ''}`, { peligro: true, textoOk: 'Cancelar gasto' }))) return;
        try {
          const res = await api(`/gastos/${x.id}/cancelar`, { method: 'POST' });
          toast(res.regreso_a_caja ? 'Gasto cancelado; el dinero regresó a la caja' : 'Gasto cancelado', 'aviso');
          cargar().catch(error);
        } catch (e) { error(e); }
      }));
    };
    $$('[data-r]', cont).forEach((b) => b.addEventListener('click', () => { r = { id: b.dataset.r, ...rango(b.dataset.r) }; cargar().catch(error); }));
    $('#g-nuevo', cont).addEventListener('click', async () => { if (await nuevoGasto()) cargar().catch(error); });
    $('#g-csv', cont).addEventListener('click', () => {
      if (!datos?.gastos.length) return toast('No hay gastos para exportar', 'aviso');
      const celda = (v) => { let t = String(v ?? ''); if (/^[=+\-@]/u.test(t) && !/^-?\d/u.test(t)) t = `'${t}`; return /[",\n]/u.test(t) ? `"${t.replace(/"/gu, '""')}"` : t; };
      const filas = [['Fecha', 'Categoría', 'Concepto', 'Método', 'De caja', 'Monto', 'Estado', 'Registró', 'Notas'],
        ...datos.gastos.map((x) => [x.fecha_local, x.categoria, x.concepto, x.metodo, x.de_caja ? 'sí' : 'no', x.monto, x.cancelado ? 'cancelado' : 'vigente', x.usuario, x.notas])];
      const blob = new Blob([`﻿${filas.map((f) => f.map(celda).join(',')).join('\r\n')}`], { type: 'text/csv' });
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `gastos_${r.desde}_${r.hasta}.csv` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
    await cargar();
  },
});
