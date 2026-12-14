// Turnos de caja: apertura, entradas/salidas, corte X, corte Z con arqueo e historial.
import {
  estado, api, $, $$, esc, dinero, cantidad, fecha, r2, toast, error, modal, formulario, registrarRuta, encabezado, tabla, puede,
} from './core.js';
import { imprimirCorte, nombreMetodo } from './ticket.js';
import { contador, cajonHtml, arqueoHtml, piezaHtml } from './denominaciones.js';

const cajas = () => String(estado.tienda.cajas || 'Caja 1').split(',').map((s) => s.trim()).filter(Boolean);

export async function dialogoAbrirCaja() {
  const cont = contador({ id: 'conteo-apertura' });
  const r = await modal({
    titulo: `🔓 Abrir ${estado.caja}`, ancho: 640,
    cuerpo: `<div class="form-grid">
        <label class="field"><span>Caja (esta terminal)</span><select id="caja-sel">${cajas().map((c) => `<option ${c === estado.caja ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        <label class="field"><span>Fondo inicial en efectivo</span><input id="fondo" class="cantidad-grande" inputmode="decimal" autofocus placeholder="0.00"></label>
      </div>
      <details class="conteo-plegable"><summary>💵 Contar el fondo por billetes y monedas</summary>${cont.html}</details>`,
    acciones: [{ texto: 'Cancelar', clase: 'ghost' }, {
      texto: 'Abrir caja', clase: 'primary', accion: async (cerrar, raiz) => {
        const fondo = Number($('#fondo', raiz).value.replace(',', '.'));
        if (!Number.isFinite(fondo) || fondo < 0 || $('#fondo', raiz).value === '') return toast('Escribe el fondo inicial (puede ser 0)', 'error');
        const caja = $('#caja-sel', raiz).value;
        estado.caja = caja;
        localStorage.setItem('pos_caja', caja);
        const den = raiz.conteo.valores();
        cerrar(await api('/turno/abrir', { method: 'POST', body: { caja, fondo, denominaciones: Object.keys(den).length ? den : undefined } }));
      },
    }],
    alAbrir: (raiz) => {
      raiz.conteo = cont.conectar(raiz, (total) => { if (total > 0) $('#fondo', raiz).value = String(total); });
      $('#fondo', raiz).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('footer .primary', raiz).click(); } });
    },
  });
  if (r?.turno) {
    toast(`${r.turno.caja} abierta con ${dinero(r.turno.fondo)}`);
    r.turno.usuario = estado.usuario.nombre;
  }
  return r?.turno ? r : null;
}

export async function dialogoMovimiento(tipo, { monto = '', motivo = '', piezas = null } = {}) {
  const cont = contador({ id: 'conteo-mov', inicial: piezas || {} });
  const r = await modal({
    titulo: tipo === 'entrada' ? '➕ Entrada de efectivo' : '➖ Salida / retiro de efectivo', ancho: 620,
    cuerpo: `<div class="form-grid">
        <label class="field"><span>Monto</span><input id="monto-mov" class="cantidad-grande" inputmode="decimal" autofocus value="${esc(String(monto))}"></label>
        <label class="field"><span>Motivo</span><input id="motivo-mov" maxlength="160" value="${esc(motivo)}" placeholder="${tipo === 'entrada' ? 'Ej. Cambio adicional' : 'Ej. Retiro parcial (sangría), pago a proveedor'}"></label>
      </div>
      <details class="conteo-plegable" ${piezas ? 'open' : ''}><summary>💵 Contar por billetes y monedas</summary>${cont.html}</details>`,
    acciones: [{ texto: 'Cancelar', clase: 'ghost' }, {
      texto: 'Registrar', clase: 'primary', accion: async (cerrar, raiz) => {
        const monto = Number($('#monto-mov', raiz).value.replace(',', '.'));
        const motivo = $('#motivo-mov', raiz).value.trim();
        if (!(monto > 0)) return toast('Escribe el monto', 'error');
        if (!motivo) return toast('Escribe el motivo', 'error');
        const den = raiz.conteo.valores();
        cerrar(await api('/turno/movimiento', { method: 'POST', body: { monto, motivo, tipo, caja: estado.caja, denominaciones: Object.keys(den).length ? den : undefined } }));
      },
    }],
    alAbrir: (raiz) => { raiz.conteo = cont.conectar(raiz, (total) => { if (total > 0) $('#monto-mov', raiz).value = String(total); }); },
  });
  if (r) toast('Movimiento registrado');
  return r;
}

function piezasMov(j) {
  let o = null;
  try { o = typeof j === 'string' ? JSON.parse(j) : j; } catch { o = null; }
  if (!o) return '<span class="muted">—</span>';
  return `<div class="desglose izq">${Object.entries(o).sort((a, b) => b[0] - a[0]).map(([d, n]) => piezaHtml(Number(d), n)).join('')}</div>`;
}

function resumenHtml(c) {
  const t = c.turno;
  const k = (icono, color, etq, valor, sub, formato = 'dinero') => `<div class="kpi kpi-pro" style="--kc:${color}">
      <div class="kpi-top"><span class="kpi-ico">${icono}</span><div class="etq">${esc(etq)}</div></div>
      <div class="val" data-contar="${valor}" data-formato="${formato}">${formato === 'dinero' ? esc(dinero(valor)) : esc(String(valor))}</div><div class="sub">${sub}</div></div>`;
  return `<div class="kpis">
      ${k('🧾', '#3b82f6', 'Venta del turno', c.ventas.total, `${esc(String(c.ventas.tickets))} tickets · promedio ${esc(dinero(c.ventas.promedio))}`)}
      ${k('💵', '#16a34a', 'Efectivo esperado', c.efectivo_esperado, `Fondo ${esc(dinero(t.fondo))}`)}
      ${k('💳', '#7c3aed', 'Tarjeta', c.por_metodo.tarjeta || 0, `Transferencias ${esc(dinero(c.por_metodo.transferencia || 0))}`)}
      ${k('📦', '#f59e0b', 'Artículos', c.ventas.articulos, `Descuentos ${esc(dinero(c.ventas.descuentos))}`, 'dec1')}
    </div>
      ${c.cajon ? `<div class="card cajon-card"><h2>🗃 ${t.cerrado ? 'Cajón estimado al cierre' : 'Cajón en vivo'}</h2>${cajonHtml(c.cajon)}
        ${!t.cerrado && c.cajon.retiro ? `<div class="aviso-cambio">💰 El efectivo pasó el tope de ${esc(dinero(c.cajon.tope))}. Retiro sugerido: ${Object.entries(c.cajon.retiro.piezas).sort((a, b) => b[0] - a[0]).map(([d, n]) => piezaHtml(Number(d), n)).join(' ')} = <b>${esc(dinero(c.cajon.retiro.monto))}</b>
          <button class="btn sm primary" data-a="retiro">Registrar retiro</button></div>` : ''}
        ${c.cajon.arqueo?.length ? `<h3 style="margin-top:14px">Arqueo por denominación</h3>${arqueoHtml(c.cajon.arqueo)}` : ''}</div>` : ''}
    <div class="grid-2">
      <div class="card"><h2>Por forma de pago</h2>${tabla([{ titulo: 'Método', valor: (f) => esc(nombreMetodo(f[0])) }, { titulo: 'Importe', clase: 'num', valor: (f) => esc(dinero(f[1])) }],
        Object.entries(c.por_metodo), { vacio: 'Aún no hay ventas' })}</div>
      <div class="card"><h2>Movimientos de efectivo</h2>${tabla([
        { titulo: 'Hora', valor: (m) => esc(fecha(m.fecha)) }, { titulo: 'Tipo', valor: (m) => `<span class="badge ${m.tipo === 'entrada' ? 'verde' : 'rojo'}">${esc(m.tipo)}</span>` },
        { titulo: 'Motivo', campo: 'motivo' }, { titulo: 'Monto', clase: 'num', valor: (m) => esc(dinero(m.monto)) },
        { titulo: 'Piezas', valor: (m) => piezasMov(m.denominaciones) }], c.movimientos, { vacio: 'Sin entradas ni salidas' })}</div>
    </div>`;
}

async function cerrarCaja(c, recargar) {
  const cont = contador({ id: 'conteo-cierre', esperado: c.cajon?.piezas || {} });
  let valores = {};
  const r = await modal({
    titulo: `🔒 Corte Z · ${c.turno.caja}`, ancho: 820,
    cuerpo: `<p class="muted">Cuenta el efectivo del cajón: toca cada billete o moneda, usa + y − (o las flechas ↑ ↓), o escribe solo el total.</p>
      ${c.cajon ? '<label class="check"><input type="checkbox" id="ver-esp"> Mostrar cuántas piezas debería haber de cada una (sin marcar = conteo a ciegas)</label>' : ''}
      <div id="zona-conteo">${cont.html}</div>

      <div class="form-grid" style="margin-top:12px"><label class="field"><span>Total contado</span><input id="contado" class="cantidad-grande" inputmode="decimal"></label>
      <div class="field"><span>Esperado</span><div class="cantidad-grande neutro">${esc(dinero(c.efectivo_esperado))}</div></div></div>
      <div id="dif" class="diferencia"></div>
      <label class="field completo" style="margin-top:10px"><span>Notas</span><input id="notas" maxlength="300" placeholder="Opcional"></label>`,
    acciones: [{ texto: 'Cancelar', clase: 'ghost' }, {
      texto: 'Cerrar caja e imprimir', clase: 'danger', accion: async (cerrar, raiz) => {
        const contado = Number($('#contado', raiz).value.replace(',', '.'));
        if (!Number.isFinite(contado) || $('#contado', raiz).value === '') return toast('Escribe el efectivo contado', 'error');
        const res = await api('/turno/cerrar', { method: 'POST', body: { caja: c.turno.caja, contado, denominaciones: valores, notas: $('#notas', raiz).value } });
        cerrar(res);
      },
    }],
    alAbrir: (raiz) => {
      const total = $('#contado', raiz);
      const dif = () => {
        const v = Number(total.value.replace(',', '.'));
        if (total.value === '' || !Number.isFinite(v)) { $('#dif', raiz).innerHTML = ''; return; }
        const d = r2(v - c.efectivo_esperado);
        $('#dif', raiz).innerHTML = Math.abs(d) < 0.01 ? '<span class="badge verde">✔ Cuadra exacto</span>'
          : `<span class="badge ${d > 0 ? 'azul' : 'rojo'}">${d > 0 ? 'Sobrante' : 'Faltante'}: ${esc(dinero(Math.abs(d)))}</span>`;
      };
      cont.conectar(raiz, (t, v) => {
        valores = v;
        if (Object.keys(v).length) total.value = String(t);
        dif();
      });
      $('#ver-esp', raiz)?.addEventListener('change', (e) => $('#zona-conteo', raiz).classList.toggle('ver-esp', e.target.checked));
      total.addEventListener('input', dif);
    },
  });
  if (r) {
    imprimirCorte(r);
    const d = r.turno.diferencia;
    toast(Math.abs(d) < 0.01 ? 'Caja cerrada: cuadró exacto' : `Caja cerrada · ${d > 0 ? 'sobrante' : 'faltante'} ${dinero(Math.abs(d))}`, Math.abs(d) < 0.01 ? 'ok' : 'aviso', 6000);
    recargar();
  }
}

async function render(cont) {
  const pintar = async () => {
    cont.innerHTML = `${encabezado('Caja y cortes', `<select id="sel-caja">${cajas().map((c) => `<option ${c === estado.caja ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>`)}
      <div id="turno-actual"><div class="muted">Cargando…</div></div><div class="card" style="margin-top:16px"><h2>Historial de turnos</h2><div id="historial"></div></div>`;
    $('#sel-caja', cont).addEventListener('change', (e) => { estado.caja = e.target.value; localStorage.setItem('pos_caja', estado.caja); pintar(); });
    let c;
    try { c = await api('/turno', { query: { caja: estado.caja } }); } catch (e) { error(e); return; }
    const zona = $('#turno-actual', cont);
    if (!c.turno) {
      zona.innerHTML = `<div class="vacio"><p><b>${esc(estado.caja)} está cerrada.</b></p><button class="btn primary lg" id="abrir">🔓 Abrir caja</button></div>`;
      $('#abrir', zona).onclick = async () => { if (await dialogoAbrirCaja()) pintar(); };
    } else {
      zona.innerHTML = `<div class="card resumen-turno"><div class="toolbar"><div><b>${esc(c.turno.caja)}</b> · Turno #${esc(String(c.turno.id))} · abrió <b>${esc(c.turno.usuario || '')}</b> el ${esc(fecha(c.turno.abierto))}</div>
        <span class="espacio"></span>
        <button class="btn" data-a="entrada">➕ Entrada</button><button class="btn" data-a="salida">➖ Salida</button>
        <button class="btn" data-a="x">🖨 Corte X (parcial)</button><button class="btn danger" data-a="z">🔒 Cerrar caja (Corte Z)</button></div></div>
        ${resumenHtml(c)}`;
      $$('[data-a]', zona).forEach((b) => b.addEventListener('click', async () => {
        const a = b.dataset.a;
        if (a === 'entrada' || a === 'salida') { if (await dialogoMovimiento(a)) pintar(); }
        if (a === 'retiro' && c.cajon?.retiro) {
          if (await dialogoMovimiento('salida', { monto: c.cajon.retiro.monto, motivo: 'Retiro parcial (sangría)', piezas: c.cajon.retiro.piezas })) pintar();
        }
        if (a === 'x') imprimirCorte(c);
        if (a === 'z') {
          if (c.turno.usuario_id !== estado.usuario.id && !puede('turnos_todos')) return toast('Solo quien abrió la caja o un gerente puede cerrarla', 'error');
          await cerrarCaja(c, pintar);
        }
      }));
    }
    try {
      const turnos = await api('/turnos', { query: { limit: 40 } });
      $('#historial', cont).innerHTML = tabla([
        { titulo: '#', campo: 'id' }, { titulo: 'Caja', campo: 'caja' }, { titulo: 'Cajero', campo: 'usuario' },
        { titulo: 'Apertura', valor: (t) => esc(fecha(t.abierto)) }, { titulo: 'Cierre', valor: (t) => (t.cerrado ? esc(fecha(t.cerrado)) : '<span class="badge verde">Abierta</span>') },
        { titulo: 'Tickets', clase: 'num', campo: 'tickets' }, { titulo: 'Vendido', clase: 'num', valor: (t) => esc(dinero(t.vendido)) },
        { titulo: 'Diferencia', clase: 'num', valor: (t) => (t.cerrado ? `<span class="badge ${Math.abs(t.diferencia) < 0.01 ? 'verde' : t.diferencia > 0 ? 'azul' : 'rojo'}">${esc(dinero(t.diferencia))}</span>` : '—') },
      ], turnos, { vacio: 'Aún no hay turnos', clic: true });
      $$('#historial tr[data-fila]', cont).forEach((tr) => tr.addEventListener('click', async () => {
        try {
          const corte = await api(`/turnos/${turnos[Number(tr.dataset.fila)].id}`);
          const ok = await modal({ titulo: `Turno #${corte.turno.id} · ${corte.turno.caja}`, ancho: 860, cuerpo: resumenHtml(corte),
            acciones: [{ texto: 'Cerrar', clase: 'ghost' }, { texto: '🖨 Imprimir corte', clase: 'primary', valor: true }] });
          if (ok) imprimirCorte(corte);
        } catch (e) { error(e); }
      }));
    } catch (e) { error(e); }
  };
  await pintar();
}

registrarRuta('caja', { titulo: 'Caja y cortes', icono: '💰', grupo: 'Operación', permiso: 'turno', render });
