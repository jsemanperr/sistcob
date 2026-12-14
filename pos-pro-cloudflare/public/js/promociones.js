// Promociones: descuentos por porcentaje y NxM (3x2, 2x1…) por producto, categoría o toda la tienda.
import {
  api, html, esc, dinero, hoyLocal, toast, error, modal, confirmar, tabla, encabezado, registrarRuta, $, $$,
} from './core.js';
import { buscadorProducto, leerNumero } from './bo-comun.js';

const fechaCorta = (d) => (d ? d.split('-').reverse().join('/') : '');

function estadoPromo(p, hoy = hoyLocal()) {
  if (!p.activa) return { id: 'inactiva', texto: 'Inactiva', clase: '' };
  if (p.inicio && p.inicio > hoy) return { id: 'programada', texto: 'Programada', clase: 'azul' };
  if (p.fin && p.fin < hoy) return { id: 'vencida', texto: 'Vencida', clase: 'rojo' };
  return { id: 'vigente', texto: 'Vigente', clase: 'verde' };
}
const descripcion = (p) => (p.tipo === 'nxm' ? `${p.lleva}x${p.paga}` : `${Number(p.valor).toLocaleString('es-MX', { maximumFractionDigits: 2 })} % de descuento`);
function alcanceTexto(p) {
  if (p.alcance === 'todo') return 'Toda la tienda';
  if (p.alcance === 'categoria') return `Categoría: ${p.categoria || '(eliminada)'}`;
  return `Producto: ${p.producto || '(eliminado)'}`;
}
function vigencia(p) {
  if (p.inicio && p.fin) return `Del ${fechaCorta(p.inicio)} al ${fechaCorta(p.fin)}`;
  if (p.inicio) return `Desde el ${fechaCorta(p.inicio)}`;
  if (p.fin) return `Hasta el ${fechaCorta(p.fin)}`;
  return 'Sin fecha límite';
}
const FILTROS = [
  { id: '', texto: 'Todas' }, { id: 'vigente', texto: 'Vigentes' }, { id: 'programada', texto: 'Programadas' },
  { id: 'vencida', texto: 'Vencidas' }, { id: 'inactiva', texto: 'Inactivas' },
];

registrarRuta('promociones', {
  titulo: 'Promociones', icono: '🏷', grupo: 'Catálogo', permiso: 'promociones',
  render: async (cont) => {
    let promos = [];
    let categorias = [];
    let filtro = '';
    let filas = [];
    cont.innerHTML = `${encabezado('Promociones', '<button type="button" class="btn primary" id="pr-nueva">＋ Nueva promoción</button>')}
      <div class="toolbar"><div class="bo-chips">${FILTROS.map((f) => `<button type="button" class="chip ${f.id ? '' : 'activo'}" data-f="${f.id}">${esc(f.texto)}</button>`).join('')}</div>
      <span class="espacio"></span><span class="muted bo-mini">Las promociones se aplican solas en la caja. Si un producto tiene varias, se usa la de mayor ahorro.</span></div>
      <div id="pr-lista"><div class="vacio">Cargando…</div></div>`;
    const lista = $('#pr-lista', cont);

    const pintar = () => {
      const hoy = hoyLocal();
      filas = promos.filter((p) => !filtro || estadoPromo(p, hoy).id === filtro);
      lista.innerHTML = tabla([
        { titulo: 'Promoción', valor: (p) => html`<b>${p.nombre}</b>`.toString() },
        { titulo: 'Tipo', valor: (p) => `<span class="badge ${p.tipo === 'nxm' ? 'azul' : 'ambar'}">${esc(descripcion(p))}</span>` },
        { titulo: 'Aplica a', valor: (p) => esc(alcanceTexto(p)) },
        { titulo: 'Vigencia', valor: (p) => esc(vigencia(p)) },
        { titulo: 'Estado', valor: (p) => { const e = estadoPromo(p, hoy); return `<span class="badge ${e.clase}">${esc(e.texto)}</span>`; } },
        {
          titulo: '', clase: 'num', valor: (p) => `<div class="bo-acciones">
            <button type="button" class="btn sm ghost" data-toggle="${p.id}">${p.activa ? 'Pausar' : 'Activar'}</button>
            <button type="button" class="btn sm" data-ed="${p.id}">Editar</button>
            <button type="button" class="btn sm ghost" data-del="${p.id}" title="Eliminar">🗑️</button></div>`,
        },
      ], filas, { vacio: filtro ? 'No hay promociones en este estado' : 'Aún no tienes promociones. Crea un 3x2 o un descuento por categoría.' });
    };
    const cargar = async () => {
      try {
        [promos, categorias] = await Promise.all([api('/promociones'), api('/categorias')]);
        pintar();
      } catch (e) { error(e); lista.innerHTML = `<div class="vacio">${esc(e.message)}</div>`; }
    };
    const datosDe = (p) => ({
      nombre: p.nombre, tipo: p.tipo, valor: p.valor, lleva: p.lleva, paga: p.paga, alcance: p.alcance,
      producto_id: p.producto_id, categoria_id: p.categoria_id, inicio: p.inicio || null, fin: p.fin || null, activa: !!p.activa,
    });

    $$('[data-f]', cont).forEach((b) => b.addEventListener('click', () => {
      filtro = b.dataset.f;
      $$('[data-f]', cont).forEach((x) => x.classList.toggle('activo', x === b));
      pintar();
    }));
    $('#pr-nueva', cont).addEventListener('click', async () => { if (await editarPromo(null, categorias)) cargar(); });
    lista.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-ed], [data-del], [data-toggle]');
      if (!b) return;
      const p = promos.find((x) => x.id === Number(b.dataset.ed || b.dataset.del || b.dataset.toggle));
      if (!p) return;
      try {
        if (b.dataset.ed) { if (await editarPromo(p, categorias)) cargar(); return; }
        if (b.dataset.toggle) {
          await api(`/promociones/${p.id}`, { method: 'PUT', body: { ...datosDe(p), activa: !p.activa } });
          toast(p.activa ? 'Promoción pausada' : 'Promoción activada');
          return cargar();
        }
        if (!(await confirmar(`¿Eliminar la promoción «${p.nombre}»? Esta acción no se puede deshacer.`, { textoOk: 'Eliminar', peligro: true }))) return;
        await api(`/promociones/${p.id}`, { method: 'DELETE' });
        toast('Promoción eliminada');
        cargar();
      } catch (err) { error(err); }
    });
    await cargar();
  },
});

function editarPromo(p, categorias) {
  const v = p || { tipo: 'porcentaje', alcance: 'producto', activa: 1, valor: '', lleva: 3, paga: 2 };
  let producto = p?.producto_id ? { id: p.producto_id, nombre: p.producto } : null;
  return modal({
    titulo: p ? `Editar promoción: ${p.nombre}` : 'Nueva promoción', ancho: 640,
    cuerpo: html`<form class="form-grid" id="pf" novalidate>
      <label class="field completo"><span>Nombre de la promoción *</span><input name="nombre" maxlength="80" value="${v.nombre || ''}" placeholder="Ej. 3x2 en refrescos" autofocus autocomplete="off"></label>
      <label class="field"><span>Tipo</span><select name="tipo">
        <option value="porcentaje" ${v.tipo === 'porcentaje' ? 'selected' : ''}>Descuento por porcentaje</option>
        <option value="nxm" ${v.tipo === 'nxm' ? 'selected' : ''}>NxM (lleva N, paga M)</option></select></label>
      <label class="field" data-solo="porcentaje"><span>Porcentaje de descuento *</span><input name="valor" inputmode="decimal" value="${v.valor ?? ''}" placeholder="Ej. 10" autocomplete="off">
        <small>Entre 0.1 y 100 %.</small></label>
      <div class="bo-nxm" data-solo="nxm">
        <label class="field"><span>Lleva *</span><input name="lleva" inputmode="numeric" value="${v.lleva ?? 3}" autocomplete="off"></label>
        <label class="field"><span>Paga *</span><input name="paga" inputmode="numeric" value="${v.paga ?? 2}" autocomplete="off"></label>
        <small class="muted completo" id="pf-nxm"></small>
      </div>
      <label class="field"><span>Aplica a</span><select name="alcance">
        <option value="producto" ${v.alcance === 'producto' ? 'selected' : ''}>Un producto</option>
        <option value="categoria" ${v.alcance === 'categoria' ? 'selected' : ''}>Una categoría</option>
        <option value="todo" ${v.alcance === 'todo' ? 'selected' : ''}>Toda la tienda</option></select></label>
      <div class="field" data-alcance="producto"><span>Producto *</span><div id="pf-prod-sel" class="bo-prod-sel"></div><div id="pf-buscar"></div></div>
      <label class="field" data-alcance="categoria"><span>Categoría *</span><select name="categoria_id"><option value="">Elige una categoría</option>
        ${categorias.map((c) => html`<option value="${c.id}" ${c.id === v.categoria_id ? 'selected' : ''}>${c.emoji || ''} ${c.nombre}</option>`)}</select></label>
      <label class="field"><span>Inicia</span><input type="date" name="inicio" value="${v.inicio || ''}"><small>Vacío = desde hoy.</small></label>
      <label class="field"><span>Termina</span><input type="date" name="fin" value="${v.fin || ''}"><small>Vacío = sin fecha límite.</small></label>
      <label class="check completo"><input type="checkbox" name="activa" ${v.activa ? 'checked' : ''}> Promoción activa</label>
    </form>`.toString(),
    acciones: [
      { texto: 'Cancelar', clase: 'ghost' },
      {
        texto: p ? 'Guardar cambios' : 'Crear promoción', clase: 'primary', accion: async (cerrar, raiz) => {
          const f = $('#pf', raiz);
          const marcar = (el, msg) => { el.classList.add('invalido'); el.focus(); toast(msg, 'error'); };
          $$('.invalido', f).forEach((x) => x.classList.remove('invalido'));
          const body = {
            nombre: f.nombre.value.trim(), tipo: f.tipo.value, alcance: f.alcance.value, activa: f.activa.checked,
            inicio: f.inicio.value || null, fin: f.fin.value || null,
          };
          if (!body.nombre) return marcar(f.nombre, 'Escribe el nombre de la promoción');
          if (body.tipo === 'porcentaje') {
            body.valor = leerNumero(f.valor.value);
            if (body.valor === null || body.valor < 0.1 || body.valor > 100) return marcar(f.valor, 'El porcentaje debe estar entre 0.1 y 100');
          } else {
            body.lleva = leerNumero(f.lleva.value);
            body.paga = leerNumero(f.paga.value);
            if (!Number.isInteger(body.lleva) || body.lleva < 2 || body.lleva > 100) return marcar(f.lleva, '«Lleva» debe ser un entero entre 2 y 100');
            if (!Number.isInteger(body.paga) || body.paga < 1 || body.paga >= body.lleva) return marcar(f.paga, '«Paga» debe ser entero y menor que «Lleva» (ej. 3x2)');
          }
          if (body.alcance === 'producto') {
            if (!producto) return marcar($('#pf-buscar input', raiz), 'Elige el producto de la promoción');
            body.producto_id = producto.id;
          } else if (body.alcance === 'categoria') {
            if (!f.categoria_id.value) return marcar(f.categoria_id, 'Elige la categoría');
            body.categoria_id = Number(f.categoria_id.value);
          }
          if (body.inicio && body.fin && body.fin < body.inicio) return marcar(f.fin, 'La fecha de término es anterior a la de inicio');
          if (p) await api(`/promociones/${p.id}`, { method: 'PUT', body });
          else await api('/promociones', { method: 'POST', body });
          toast(p ? 'Promoción actualizada' : 'Promoción creada');
          cerrar(true);
        },
      },
    ],
    alAbrir: (raiz) => {
      const f = $('#pf', raiz);
      const pintarProducto = () => {
        $('#pf-prod-sel', raiz).innerHTML = producto
          ? html`<span class="chip activo">${producto.emoji || '📦'} ${producto.nombre}${producto.precio !== undefined ? ` · ${dinero(producto.precio)}` : ''}</span>
            <button type="button" class="btn sm ghost" id="pf-quitar">Cambiar</button>`.toString()
          : '<span class="muted">Ningún producto elegido</span>';
        $('#pf-buscar', raiz).classList.toggle('oculto', !!producto);
        $('#pf-quitar', raiz)?.addEventListener('click', () => { producto = null; pintarProducto(); $('#pf-buscar input', raiz)?.focus(); });
      };
      buscadorProducto($('#pf-buscar', raiz), { alElegir: (x) => { producto = x; pintarProducto(); } });
      const actualizar = () => {
        $$('[data-solo]', f).forEach((el) => el.classList.toggle('oculto', el.dataset.solo !== f.tipo.value));
        $$('[data-alcance]', f).forEach((el) => el.classList.toggle('oculto', el.dataset.alcance !== f.alcance.value));
        const l = Number(f.lleva.value); const pg = Number(f.paga.value);
        $('#pf-nxm', raiz).textContent = l > pg && pg > 0
          ? `El cliente lleva ${l} y paga ${pg}: ahorra ${((1 - pg / l) * 100).toFixed(1)} % por cada ${l} piezas.` : '';
      };
      f.addEventListener('input', actualizar);
      f.addEventListener('change', actualizar);
      f.addEventListener('submit', (e) => e.preventDefault());
      pintarProducto();
      actualizar();
    },
  });
}
