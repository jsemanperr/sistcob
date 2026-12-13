// Turnos de caja: apertura, entradas/salidas, corte X, corte Z con arqueo e historial.
import {
  estado, api, $, $$, esc, dinero, cantidad, fecha, r2, toast, error, modal, formulario, registrarRuta, encabezado, tabla, puede,
} from './core.js';
import { imprimirCorte, nombreMetodo } from './ticket.js';

const cajas = () => String(estado.tienda.cajas || 'Caja 1').split(',').map((s) => s.trim()).filter(Boolean);

export async function dialogoAbrirCaja() {
  const r = await formulario({
    titulo: `🔓 Abrir ${estado.caja}`, textoOk: 'Abrir caja', ancho: 420,
    campos: [
      { nombre: 'caja', etiqueta: 'Caja (esta terminal)', tipo: 'select', valor: estado.caja, opciones: cajas().map((c) => ({ valor: c, texto: c })), ancho: 'completo' },
      { nombre: 'fondo', etiqueta: 'Fondo inicial en efectivo', tipo: 'number', valor: '', requerido: true, autofocus: true, ancho: 'completo',
        ayuda: 'El cambio con el que empiezas el turno' },
    ],
    enviar: (d) => {
      estado.caja = d.caja;
      localStorage.setItem('pos_caja', d.caja);
      return api('/turno/abrir', { method: 'POST', body: { caja: d.caja, fondo: d.fondo } });
    },
  });
  if (r?.turno) {
    toast(`${r.turno.caja} abierta con ${dinero(r.turno.fondo)}`);
    r.turno.usuario = estado.usuario.nombre;
  }
  return r?.turno ? r : null;
}

export async function dialogoMovimiento(tipo) {
  const r = await formulario({
    titulo: tipo === 'entrada' ? '➕ Entrada de efectivo' : '➖ Salida de efectivo', textoOk: 'Registrar', ancho: 440,
    campos: [
      { nombre: 'monto', etiqueta: 'Monto', tipo: 'number', requerido: true, autofocus: true },
      { nombre: 'motivo', etiqueta: 'Motivo', requerido: true, placeholder: tipo === 'entrada' ? 'Ej. Cambio adicional' : 'Ej. Pago a proveedor, retiro parcial' },
    ],
    enviar: (d) => api('/turno/movimiento', { method: 'POST', body: { ...d, tipo, caja: estado.caja } }),
  });
  if (r) toast('Movimiento registrado');
  return r;
}

function resumenHtml(c) {
  const t = c.turno;
  return `<div class="kpis">
      <div class="kpi"><div class="etq">Venta del turno</div><div class="val">${esc(dinero(c.ventas.total))}</div><div class="sub">${esc(String(c.ventas.tickets))} tickets · promedio ${esc(dinero(c.ventas.promedio))}</div></div>
      <div class="kpi"><div class="etq">Efectivo esperado</div><div class="val">${esc(dinero(c.efectivo_esperado))}</div><div class="sub">Fondo ${esc(dinero(t.fondo))}</div></div>
      <div class="kpi"><div class="etq">Tarjeta</div><div class="val">${esc(dinero(c.por_metodo.tarjeta || 0))}</div><div class="sub">Transferencias ${esc(dinero(c.por_metodo.transferencia || 0))}</div></div>
      <div class="kpi"><div class="etq">Artículos</div><div class="val">${esc(cantidad(c.ventas.articulos, 'pz'))}</div><div class="sub">Descuentos ${esc(dinero(c.ventas.descuentos))}</div></div>
    </div>
    <div class="grid-2">
      <div class="card"><h2>Por forma de pago</h2>${tabla([{ titulo: 'Método', valor: (f) => esc(nombreMetodo(f[0])) }, { titulo: 'Importe', clase: 'num', valor: (f) => esc(dinero(f[1])) }],
        Object.entries(c.por_metodo), { vacio: 'Aún no hay ventas' })}</div>
      <div class="card"><h2>Movimientos de efectivo</h2>${tabla([
        { titulo: 'Hora', valor: (m) => esc(fecha(m.fecha)) }, { titulo: 'Tipo', valor: (m) => `<span class="badge ${m.tipo === 'entrada' ? 'verde' : 'rojo'}">${esc(m.tipo)}</span>` },
        { titulo: 'Motivo', campo: 'motivo' }, { titulo: 'Monto', clase: 'num', valor: (m) => esc(dinero(m.monto)) }], c.movimientos, { vacio: 'Sin entradas ni salidas' })}</div>
    </div>`;
}

async function cerrarCaja(c, recargar) {
  const denoms = String(estado.tienda.denominaciones || '1000,500,200,100,50,20,10,5,2,1,0.5').split(',').map(Number).filter((n) => n > 0);
  const valores = {};
  const r = await modal({
    titulo: `🔒 Corte Z · ${c.turno.caja}`, ancho: 640,
    cuerpo: `<p class="muted">Cuenta el efectivo del cajón. Puedes capturar por billete/moneda o escribir el total.</p>
      <div class="arqueo">${denoms.map((d) => `<label><span>${esc(dinero(d))}</span><input data-d="${d}" inputmode="numeric" placeholder="0"></label>`).join('')}</div>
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
      $$('[data-d]', raiz).forEach((i) => i.addEventListener('input', () => {
        let s = 0;
        $$('[data-d]', raiz).forEach((x) => { const n = Math.max(Number(x.value) || 0, 0); valores[x.dataset.d] = n; s += n * Number(x.dataset.d); });
        total.value = String(r2(s));
        dif();
      }));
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
