// Clientes (crédito, puntos y abonos) y proveedores.
import {
  api, html, esc, dinero, numeroFmt, fecha, toast, error, modal, formulario, confirmar, tabla, encabezado,
  registrarRuta, puede, estado, debounce, $, $$,
} from './core.js';
import { paginacion, modalAbierto } from './bo-comun.js';

const METODOS_ABONO = [{ valor: 'efectivo', texto: 'Efectivo' }, { valor: 'tarjeta', texto: 'Tarjeta' }, { valor: 'transferencia', texto: 'Transferencia' }];
const ESTADOS_VENTA = { pagada: ['Pagada', 'verde'], cancelada: ['Cancelada', 'rojo'], devolucion_parcial: ['Dev. parcial', 'ambar'], devuelta: ['Devuelta', 'ambar'] };
const telefonoFmt = (t) => (t && /^\d{10}$/u.test(t) ? `${t.slice(0, 2)} ${t.slice(2, 6)} ${t.slice(6)}` : t || '');
const disponible = (c) => Math.max((Number(c.limite_credito) || 0) - (Number(c.saldo) || 0), 0);

// ====================================================================== Clientes
registrarRuta('clientes', {
  titulo: 'Clientes', icono: '👥', grupo: 'Operación', permiso: 'clientes_ver',
  render: async (cont) => {
    const st = { q: '', filtro: '', offset: 0, limit: 30, filas: [] };
    cont.innerHTML = `${encabezado('Clientes', puede('clientes_crear') ? '<button type="button" class="btn primary" id="cl-nuevo">＋ Nuevo cliente</button>' : '')}
      <div class="toolbar">
        <input type="search" class="buscar" id="cl-q" placeholder="Buscar por nombre, teléfono, correo o RFC…" aria-label="Buscar cliente">
        <div class="bo-chips"><button type="button" class="chip activo" data-f="">Todos</button><button type="button" class="chip" data-f="deudores">Con adeudo</button></div>
      </div>
      <div id="cl-lista"><div class="vacio">Cargando…</div></div><div id="cl-pag"></div>`;
    const lista = $('#cl-lista', cont);

    const cargar = async () => {
      try {
        st.filas = await api('/clientes', { query: { q: st.q, filtro: st.filtro, limit: st.limit, offset: st.offset } });
        lista.innerHTML = tabla([
          { titulo: 'Cliente', valor: (c) => html`<b>${c.nombre}</b><small class="muted bo-bloque">${c.email || c.rfc || ''}</small>`.toString() },
          { titulo: 'Teléfono', valor: (c) => esc(telefonoFmt(c.telefono) || '—') },
          { titulo: 'Puntos', clase: 'num', valor: (c) => esc(numeroFmt(c.puntos, Number.isInteger(c.puntos) ? 0 : 2)) },
          { titulo: 'Saldo', clase: 'num', valor: (c) => (c.saldo > 0 ? `<span class="badge rojo">${esc(dinero(c.saldo))}</span>` : '<span class="muted">$0.00</span>') },
          { titulo: 'Límite de crédito', clase: 'num', valor: (c) => (c.limite_credito > 0 ? esc(dinero(c.limite_credito)) : '<span class="muted">Sin crédito</span>') },
          { titulo: 'Disponible', clase: 'num', valor: (c) => (c.limite_credito > 0 ? esc(dinero(disponible(c))) : '—') },
        ], st.filas, {
          clic: true,
          vacio: st.q || st.filtro ? 'No hay clientes con esos filtros' : 'Aún no tienes clientes registrados.',
        });
        paginacion($('#cl-pag', cont), { offset: st.offset, limit: st.limit, n: st.filas.length }, (o) => { st.offset = o; cargar(); });
      } catch (e) { error(e); lista.innerHTML = `<div class="vacio">${esc(e.message)}</div>`; }
    };

    $('#cl-q', cont).addEventListener('input', debounce((e) => { st.q = e.target.value.trim(); st.offset = 0; cargar(); }, 300));
    $$('[data-f]', cont).forEach((b) => b.addEventListener('click', () => {
      st.filtro = b.dataset.f; st.offset = 0;
      $$('[data-f]', cont).forEach((x) => x.classList.toggle('activo', x === b));
      cargar();
    }));
    lista.addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-fila]');
      if (tr) detalleCliente(st.filas[Number(tr.dataset.fila)].id, cargar);
    });
    $('#cl-nuevo', cont)?.addEventListener('click', async () => { if (await editarCliente()) cargar(); });
    await cargar();
    setTimeout(() => $('#cl-q', cont)?.focus(), 30);
  },
});

/** Alta/edición de cliente. Devuelve el cliente guardado o null. */
export function editarCliente(c = null) {
  const campos = [
    { nombre: 'nombre', etiqueta: 'Nombre completo', requerido: true, valor: c?.nombre, ancho: 'completo', autofocus: true },
    { nombre: 'telefono', etiqueta: 'Teléfono (10 dígitos)', tipo: 'tel', valor: c?.telefono, placeholder: 'Ej. 55 1234 5678' },
    { nombre: 'email', etiqueta: 'Correo electrónico', tipo: 'email', valor: c?.email },
    { nombre: 'rfc', etiqueta: 'RFC', valor: c?.rfc, placeholder: 'Para facturación' },
    ...(puede('clientes_editar') ? [{
      nombre: 'limite_credito', etiqueta: 'Límite de crédito', tipo: 'number', valor: c?.limite_credito ?? 0,
      ayuda: 'Monto máximo que puede deber. 0 = sin crédito.',
    }] : []),
    { nombre: 'direccion', etiqueta: 'Dirección', tipo: 'textarea', valor: c?.direccion, ancho: 'completo' },
    { nombre: 'notas', etiqueta: 'Notas', tipo: 'textarea', valor: c?.notas, ancho: 'completo' },
  ];
  return formulario({
    titulo: c ? `Editar cliente: ${c.nombre}` : 'Nuevo cliente', campos, ancho: 620,
    enviar: async (d) => {
      const tel = (d.telefono || '').replace(/\D/gu, '');
      if (tel && tel.length < 10) throw new Error('El teléfono debe tener 10 dígitos');
      if (d.limite_credito !== undefined && d.limite_credito !== null && d.limite_credito < 0) throw new Error('El límite de crédito no puede ser negativo');
      const body = { ...d, telefono: tel || null, limite_credito: d.limite_credito ?? (puede('clientes_editar') ? 0 : undefined) };
      const r = c ? await api(`/clientes/${c.id}`, { method: 'PUT', body }) : await api('/clientes', { method: 'POST', body });
      toast(c ? 'Cliente actualizado' : `Cliente «${r.nombre}» registrado`);
      return r;
    },
  });
}

async function detalleCliente(id, alCambiar) {
  let c;
  try { c = await api(`/clientes/${id}`); } catch (e) { return error(e); }
  const valorPunto = Number(estado.tienda.puntos_valor) || 1;
  const s = c.estadisticas || {};
  const acciones = [];
  if (puede('clientes_editar')) {
    acciones.push({
      texto: 'Desactivar', clase: 'ghost', accion: async (cerrar) => {
        if (c.saldo > 0 && !(await confirmar(`${c.nombre} todavía debe ${dinero(c.saldo)}. ¿Desactivarlo de todos modos?`, { textoOk: 'Desactivar', peligro: true }))) return;
        if (c.saldo <= 0 && !(await confirmar(`¿Desactivar a ${c.nombre}? Ya no aparecerá en la lista ni en la caja.`, { textoOk: 'Desactivar', peligro: true }))) return;
        await api(`/clientes/${c.id}`, { method: 'DELETE' });
        toast('Cliente desactivado');
        cerrar(true);
        alCambiar?.();
      },
    });
    acciones.push({
      texto: 'Editar', accion: async (cerrar) => {
        cerrar(true);
        if (await editarCliente(c)) alCambiar?.();
        detalleCliente(id, alCambiar);
      },
    });
  }
  acciones.push({ texto: 'Cerrar', clase: 'ghost' });
  if (puede('abonos') && c.saldo > 0) {
    acciones.push({
      texto: '💵 Registrar abono', clase: 'success', accion: async (cerrar) => {
        cerrar(true);
        if (await registrarAbono(c)) alCambiar?.();
        detalleCliente(id, alCambiar);
      },
    });
  }
  const cuerpo = html`<div class="bo-cliente-cab">
      <div><div class="bo-cliente-nombre">${c.nombre}</div>
        <div class="muted">${[telefonoFmt(c.telefono), c.email, c.rfc].filter(Boolean).join(' · ') || 'Sin datos de contacto'}</div>
        ${c.direccion ? html`<div class="muted">${c.direccion}</div>` : ''}
        ${c.notas ? html`<div class="bo-nota">📝 ${c.notas}</div>` : ''}
        <div class="muted bo-mini">Cliente desde ${fecha(c.creado, { hora: false })}</div></div>
    </div>
    <div class="kpis bo-kpis-mini">
      <div class="kpi"><div class="etq">Saldo deudor</div><div class="val ${c.saldo > 0 ? 'baja' : ''}">${dinero(c.saldo)}</div></div>
      <div class="kpi"><div class="etq">Crédito disponible</div><div class="val">${c.limite_credito > 0 ? dinero(disponible(c)) : '—'}</div>
        <div class="sub">${c.limite_credito > 0 ? `Límite ${dinero(c.limite_credito)}` : 'Sin crédito autorizado'}</div></div>
      <div class="kpi"><div class="etq">Puntos</div><div class="val">${numeroFmt(c.puntos, Number.isInteger(c.puntos) ? 0 : 2)}</div><div class="sub">Equivalen a ${dinero(c.puntos * valorPunto)}</div></div>
      <div class="kpi"><div class="etq">Compras</div><div class="val">${numeroFmt(s.compras || 0)}</div>
        <div class="sub">${dinero(s.gastado || 0)} en total${s.compras ? ` · prom. ${dinero(s.gastado / s.compras)}` : ''}</div></div>
    </div>
    ${s.ultima ? html`<p class="muted bo-mini">Última compra: ${fecha(s.ultima)}</p>` : ''}
    <div class="grid-2 bo-cliente-tablas">
      <div><h3 class="bo-subtitulo">Últimas compras</h3><div id="dc-ventas"></div></div>
      <div><h3 class="bo-subtitulo">Abonos</h3><div id="dc-abonos"></div></div>
    </div>`.toString();
  modal({
    titulo: 'Detalle del cliente', ancho: 920, cuerpo, acciones,
    alAbrir: (raiz, cerrar) => {
      $('#dc-ventas', raiz).innerHTML = tabla([
        { titulo: 'Folio', valor: (v) => `<b>#${esc(String(v.id).padStart(6, '0'))}</b>` },
        { titulo: 'Fecha', valor: (v) => esc(fecha(v.fecha)) },
        { titulo: 'Total', clase: 'num', valor: (v) => esc(dinero(v.total)) },
        { titulo: 'Estado', valor: (v) => { const [t, k] = ESTADOS_VENTA[v.estado] || [v.estado, '']; return `<span class="badge ${k}">${esc(t)}</span>`; } },
      ], c.ventas.slice(0, 15), { vacio: 'Sin compras registradas', clic: true });
      $('#dc-abonos', raiz).innerHTML = tabla([
        { titulo: 'Fecha', valor: (a) => esc(fecha(a.fecha)) },
        { titulo: 'Monto', clase: 'num', valor: (a) => `<b>${esc(dinero(a.monto))}</b>` },
        { titulo: 'Método', valor: (a) => esc((METODOS_ABONO.find((m) => m.valor === a.metodo)?.texto) || a.metodo) },
        { titulo: 'Recibió', valor: (a) => esc(a.usuario) },
      ], c.abonos.slice(0, 15), { vacio: 'Sin abonos registrados' });
      $('#dc-ventas', raiz).addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-fila]');
        if (!tr) return;
        const v = c.ventas[Number(tr.dataset.fila)];
        cerrar(null);
        location.hash = `#/ventas/${v.id}`;
      });
    },
  });
}

function registrarAbono(c) {
  const p = formulario({
    titulo: `Abono de ${c.nombre}`, ancho: 460, textoOk: 'Registrar abono',
    campos: [
      { nombre: 'monto', etiqueta: 'Monto del abono', tipo: 'number', requerido: true, valor: Number(c.saldo).toFixed(2), autofocus: true, ayuda: `Saldo actual: ${dinero(c.saldo)}` },
      { nombre: 'metodo', etiqueta: 'Forma de pago', tipo: 'select', opciones: METODOS_ABONO, valor: 'efectivo', ayuda: `Se registra en ${estado.caja || 'la caja actual'}. El efectivo requiere turno abierto.` },
    ],
    enviar: async (d) => {
      if (!(d.monto > 0)) throw new Error('El monto debe ser mayor a cero');
      if (d.monto > c.saldo + 0.009) throw new Error(`El cliente solo debe ${dinero(c.saldo)}`);
      const r = await api(`/clientes/${c.id}/abono`, { method: 'POST', body: { monto: d.monto, metodo: d.metodo, caja: estado.caja } });
      toast(`Abono de ${dinero(d.monto)} registrado. Saldo: ${dinero(r.saldo)}`);
      return r;
    },
  });
  const raiz = modalAbierto();
  const inMonto = raiz && $('#f_monto', raiz);
  if (inMonto) setTimeout(() => inMonto.select(), 50);
  return p;
}

// ====================================================================== Proveedores
registrarRuta('proveedores', {
  titulo: 'Proveedores', icono: '🚚', grupo: 'Catálogo', permiso: 'proveedores',
  render: async (cont) => {
    let todos = [];
    let q = '';
    cont.innerHTML = `${encabezado('Proveedores', '<button type="button" class="btn primary" id="pv-nuevo">＋ Nuevo proveedor</button>')}
      <div class="toolbar"><input type="search" class="buscar" id="pv-q" placeholder="Buscar proveedor…" aria-label="Buscar proveedor"></div>
      <div id="pv-lista"><div class="vacio">Cargando…</div></div>`;
    const lista = $('#pv-lista', cont);
    let filas = [];
    const pintar = () => {
      const n = q.toLowerCase();
      filas = todos.filter((p) => !n || [p.nombre, p.contacto, p.telefono, p.email, p.rfc].some((x) => String(x || '').toLowerCase().includes(n)));
      lista.innerHTML = tabla([
        { titulo: 'Proveedor', valor: (p) => html`<b>${p.nombre}</b>${p.notas ? html`<small class="muted bo-bloque">${p.notas}</small>` : ''}`.toString() },
        { titulo: 'Contacto', valor: (p) => esc(p.contacto || '—') },
        { titulo: 'Teléfono', valor: (p) => esc(p.telefono || '—') },
        { titulo: 'Correo', valor: (p) => (p.email ? html`<a href="mailto:${p.email}">${p.email}</a>`.toString() : '—') },
        { titulo: 'RFC', valor: (p) => esc(p.rfc || '—') },
        { titulo: 'Productos', clase: 'num', valor: (p) => esc(p.productos) },
        {
          titulo: '', clase: 'num', valor: (p) => `<div class="bo-acciones"><button type="button" class="btn sm" data-ed="${p.id}">Editar</button>
            <button type="button" class="btn sm ghost" data-del="${p.id}" title="Desactivar">🗑️</button></div>`,
        },
      ], filas, { vacio: q ? 'Ningún proveedor coincide con la búsqueda' : 'Aún no registras proveedores.' });
    };
    const cargar = async () => {
      try { todos = await api('/proveedores'); pintar(); } catch (e) { error(e); lista.innerHTML = `<div class="vacio">${esc(e.message)}</div>`; }
    };
    const editar = async (p = null) => {
      const r = await formulario({
        titulo: p ? `Editar proveedor: ${p.nombre}` : 'Nuevo proveedor', ancho: 600,
        campos: [
          { nombre: 'nombre', etiqueta: 'Nombre o razón social', requerido: true, valor: p?.nombre, ancho: 'completo', autofocus: true },
          { nombre: 'contacto', etiqueta: 'Persona de contacto / agente', valor: p?.contacto },
          { nombre: 'telefono', etiqueta: 'Teléfono / WhatsApp', tipo: 'tel', valor: p?.telefono, ayuda: 'Se usa para enviar el pedido sugerido por WhatsApp.' },
          { nombre: 'email', etiqueta: 'Correo', tipo: 'email', valor: p?.email },
          { nombre: 'rfc', etiqueta: 'RFC', valor: p?.rfc },
          { nombre: 'notas', etiqueta: 'Notas (días de visita, condiciones…)', tipo: 'textarea', valor: p?.notas, ancho: 'completo' },
        ],
        enviar: async (d) => {
          if (d.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(d.email)) throw new Error('Correo inválido');
          const body = { ...d, rfc: d.rfc ? d.rfc.toUpperCase() : '' };
          if (p) await api(`/proveedores/${p.id}`, { method: 'PUT', body });
          else await api('/proveedores', { method: 'POST', body });
          toast(p ? 'Proveedor actualizado' : 'Proveedor registrado');
          return true;
        },
      });
      if (r) cargar();
    };
    $('#pv-nuevo', cont).addEventListener('click', () => editar());
    $('#pv-q', cont).addEventListener('input', debounce((e) => { q = e.target.value.trim(); pintar(); }, 150));
    lista.addEventListener('click', async (e) => {
      const ed = e.target.closest('[data-ed]');
      if (ed) return editar(todos.find((p) => p.id === Number(ed.dataset.ed)));
      const del = e.target.closest('[data-del]');
      if (del) {
        const p = todos.find((x) => x.id === Number(del.dataset.del));
        const msg = p.productos ? `«${p.nombre}» tiene ${p.productos} productos asignados (se conservan). ¿Desactivarlo?` : `¿Desactivar al proveedor «${p.nombre}»?`;
        if (!(await confirmar(msg, { textoOk: 'Desactivar', peligro: true }))) return;
        try { await api(`/proveedores/${p.id}`, { method: 'DELETE' }); toast('Proveedor desactivado'); cargar(); } catch (err) { error(err); }
      }
    });
    await cargar();
  },
});

