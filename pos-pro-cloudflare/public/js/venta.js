// Pantalla de cobro: escáner, carrito, báscula, pagos mixtos, clientes, ventas en espera y modo sin conexión.
import {
  estado, api, $, $$, esc, dinero, cantidad, r2, r3, esGranel, toast, error, modal, confirmar, formulario,
  registrarRuta, ir, hayModal, uid, sonido, conAutorizacion, autorizar, ErrorApi, puede, debounce, eanValido,
} from './core.js';
import { imprimirTicket, compartirWhatsApp, nombreMetodo, imprimirCotizacion, urlTicket } from './ticket.js';
import { svgQr } from './qr.js';
import { dialogoAbrirCaja, dialogoMovimiento } from './caja.js';
import { listaDenominaciones, chipDenominacion, desgloseHtml, desglose, aObjeto, piezaHtml, fmtDen, cajonHtml } from './denominaciones.js';

const CLAVE_CATALOGO = 'pos_catalogo_v1';
const CLAVE_VENTA = 'pos_venta_actual';
const CLAVE_COLA = 'pos_cola_offline';
const CLAVE_ULTIMA = 'pos_ultima_venta';

let catalogo = { productos: [], categorias: [], promociones: [] };
let indice = { porId: new Map(), porCodigo: new Map(), porPlu: new Map() };
let venta = nuevaVenta();
let seleccion = -1;
let turno = null;
let vistaRaiz = null;
let categoriaActiva = 'fav';
let multiplicador = null;
let temporizador = null;

function nuevaVenta() {
  return { uid: uid(), lineas: [], cliente: null, descuento_pct: 0, autorizacion: null };
}
function guardarVenta() { localStorage.setItem(CLAVE_VENTA, JSON.stringify(venta)); }
function cargarVentaGuardada() {
  try {
    const v = JSON.parse(localStorage.getItem(CLAVE_VENTA) || 'null');
    if (v && Array.isArray(v.lineas)) venta = { ...nuevaVenta(), ...v };
  } catch { /* nada */ }
}

// ---------------- Catálogo ----------------
function indexar() {
  indice = { porId: new Map(), porCodigo: new Map(), porPlu: new Map() };
  for (const p of catalogo.productos) {
    indice.porId.set(p.id, p);
    if (p.codigo) indice.porCodigo.set(String(p.codigo), p);
    if (p.sku) indice.porCodigo.set(String(p.sku).toLowerCase(), p);
    if (p.plu) indice.porPlu.set(String(p.plu).padStart(5, '0'), p);
  }
}
async function cargarCatalogo({ silencioso = false } = {}) {
  try {
    const c = await api('/catalogo');
    catalogo = c;
    estado.tienda = { ...estado.tienda, ...c.tienda };
    localStorage.setItem(CLAVE_CATALOGO, JSON.stringify(c));
  } catch (e) {
    const guardado = localStorage.getItem(CLAVE_CATALOGO);
    if (guardado) {
      catalogo = JSON.parse(guardado);
      if (!silencioso) toast('Sin conexión: usando el catálogo guardado', 'aviso');
    } else throw e;
  }
  indexar();
}

// ---------------- Cálculo (igual al del servidor; el servidor tiene la última palabra) ----------------
function promoVigente(p) {
  const hoy = new Date(Date.now() + Number(estado.tienda.zona_horaria ?? -6) * 3600_000).toISOString().slice(0, 10);
  return (!p.inicio || p.inicio <= hoy) && (!p.fin || p.fin >= hoy);
}
function mejorPromo(prod, cant, precio) {
  let mejor = null;
  const bruto = precio * cant;
  for (const p of catalogo.promociones || []) {
    if (!promoVigente(p)) continue;
    const aplica = p.alcance === 'todo' || (p.alcance === 'producto' && p.producto_id === prod.id)
      || (p.alcance === 'categoria' && prod.categoria_id && p.categoria_id === prod.categoria_id);
    if (!aplica) continue;
    let d = 0;
    if (p.tipo === 'porcentaje') d = bruto * Math.min(Math.max(p.valor, 0), 100) / 100;
    else if (p.tipo === 'nxm' && !esGranel(prod.unidad) && p.lleva > p.paga && p.paga > 0) d = Math.floor(cant / p.lleva) * (p.lleva - p.paga) * precio;
    d = r2(d);
    if (d > 0 && (!mejor || d > mejor.descuento)) mejor = { nombre: p.nombre, descuento: d };
  }
  return mejor;
}
function calcular() {
  let subtotal = 0; let descuento = 0; let total = 0; let impuestos = 0; let articulos = 0;
  const lineas = venta.lineas.map((l) => {
    const prod = indice.porId.get(l.producto_id) || l.prod;
    if (!prod) return { ...l, faltante: true, bruto: 0, descuento: 0, total: 0, precio: 0 };
    let precio = prod.precio;
    let etiqueta = null;
    if (l.precio_manual !== undefined && l.precio_manual !== null) { precio = l.precio_manual; if (precio !== prod.precio) etiqueta = 'Precio especial'; }
    else if (prod.precio_mayoreo && prod.cantidad_mayoreo && l.cantidad >= prod.cantidad_mayoreo) { precio = prod.precio_mayoreo; etiqueta = 'Mayoreo'; }
    const bruto = r2(precio * l.cantidad);
    const promo = etiqueta ? null : mejorPromo(prod, l.cantidad, precio);
    const dPromo = promo ? promo.descuento : 0;
    let d = r2(dPromo + (bruto - dPromo) * (l.descuento_pct || 0) / 100);
    if (venta.descuento_pct > 0) d = r2(d + (bruto - d) * venta.descuento_pct / 100);
    const tot = r2(bruto - d);
    subtotal += bruto; descuento += d; total += tot;
    impuestos += prod.iva > 0 ? tot - tot / (1 + prod.iva) : 0;
    articulos += esGranel(prod.unidad) ? 1 : l.cantidad;
    return { ...l, prod, precio, bruto, descuento: d, total: tot, etiqueta: promo?.nombre || etiqueta };
  });
  return { lineas, subtotal: r2(subtotal), descuento: r2(descuento), total: r2(total), impuestos: r2(impuestos), articulos: r3(articulos) };
}

// ---------------- Carrito ----------------
function agregar(prod, cant = null, { nuevaLinea = false } = {}) {
  if (!prod) return;
  if (cant === null && esGranel(prod.unidad)) return pedirPeso(prod);
  let c = cant ?? 1;
  if (multiplicador) { c = r3(c * multiplicador); multiplicador = null; }
  if (!esGranel(prod.unidad) && !Number.isInteger(c)) return toast(`${prod.nombre} se vende por pieza: cantidad entera`, 'error');
  if (c <= 0) return;
  const i = !nuevaLinea && !esGranel(prod.unidad) ? venta.lineas.findIndex((l) => l.producto_id === prod.id && l.precio_manual == null && !l.descuento_pct) : -1;
  if (i >= 0) { venta.lineas[i].cantidad = r3(venta.lineas[i].cantidad + c); seleccion = i; }
  else {
    venta.lineas.push({ key: uid(), producto_id: prod.id, nombre: prod.nombre, unidad: prod.unidad, cantidad: c });
    seleccion = venta.lineas.length - 1;
  }
  if (prod.inventariable && prod.stock - cantidadEnCarrito(prod.id) < 0) toast(`Ojo: ${prod.nombre} queda en existencia negativa`, 'aviso', 2200);
  sonido('ok');
  guardarVenta();
  pintarCarrito(true);
}
function cantidadEnCarrito(id) { return venta.lineas.filter((l) => l.producto_id === id).reduce((s, l) => s + l.cantidad, 0); }
function quitarLinea(i) {
  if (i < 0 || i >= venta.lineas.length) return;
  venta.lineas.splice(i, 1);
  seleccion = Math.min(seleccion, venta.lineas.length - 1);
  guardarVenta();
  pintarCarrito();
}
function cambiarCantidad(i, nueva) {
  const l = venta.lineas[i];
  if (!l) return;
  const v = r3(nueva);
  if (v <= 0) return quitarLinea(i);
  if (!esGranel(l.unidad) && !Number.isInteger(v)) return toast('Cantidad entera para este producto', 'error');
  l.cantidad = v;
  guardarVenta();
  pintarCarrito();
}

// ---------------- Escáner / búsqueda ----------------
function leerEtiquetaBascula(codigo) {
  const pref = String(estado.tienda.bascula_prefijo || '20');
  if (!/^\d{13}$/u.test(codigo) || !codigo.startsWith(pref) || !eanValido(codigo)) return null;
  const plu = codigo.slice(2, 7);
  const valor = Number(codigo.slice(7, 12));
  const prod = indice.porPlu.get(plu);
  if (!prod) return null;
  if (estado.tienda.bascula_modo === 'precio') return { prod, cant: r3(valor / 100 / prod.precio) };
  return { prod, cant: r3(valor / 1000) };
}

function buscarTexto(q) {
  const t = q.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/gu, '');
  const palabras = t.split(/\s+/u).filter(Boolean);
  return catalogo.productos.filter((p) => {
    const n = p.nombre.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/gu, '');
    return palabras.every((w) => n.includes(w)) || (p.codigo && p.codigo.includes(t)) || (p.sku && p.sku.toLowerCase().startsWith(t));
  }).slice(0, 60);
}

function procesarEntrada(valor) {
  let v = valor.trim();
  if (!v) { if (venta.lineas.length) cobrar(); return; }
  // Multiplicador: "3*" o "3*750..."
  const m = v.match(/^(\d+(?:\.\d+)?)\s*[*xX]\s*(.*)$/u);
  if (m) {
    multiplicador = Number(m[1]);
    v = m[2].trim();
    if (!v) { pintarMultiplicador(); return; }
  }
  const bascula = leerEtiquetaBascula(v);
  if (bascula) { const mult = multiplicador; multiplicador = null; return agregar(bascula.prod, r3(bascula.cant * (mult || 1)), { nuevaLinea: true }); }
  const prod = indice.porCodigo.get(v) || indice.porCodigo.get(v.toLowerCase()) || indice.porPlu.get(v.padStart(5, '0'));
  if (prod && (indice.porCodigo.has(v) || indice.porCodigo.has(v.toLowerCase()) || /^\d{1,5}$/u.test(v))) {
    if (esGranel(prod.unidad) && multiplicador) { const c = multiplicador; multiplicador = null; return agregar(prod, c, { nuevaLinea: true }); }
    return agregar(prod, esGranel(prod.unidad) ? null : 1);
  }
  const res = buscarTexto(v);
  if (res.length === 1) return agregar(res[0], esGranel(res[0].unidad) ? (multiplicador ? (() => { const c = multiplicador; multiplicador = null; return c; })() : null) : 1);
  if (!res.length) {
    sonido('error');
    toast(`No se encontró "${v}"`, 'error');
    return;
  }
  dialogoBuscar(v, res);
}

function dialogoBuscar(q = '', resultados = null) {
  let lista = resultados || (q ? buscarTexto(q) : catalogo.productos.slice(0, 60));
  let sel = 0;
  const pintar = (raiz) => {
    $('.lista-busqueda', raiz).innerHTML = lista.length ? lista.map((p, i) => `<button type="button" class="res ${i === sel ? 'sel' : ''}" data-i="${i}">
      <span class="em">${esc(p.emoji || '📦')}</span><span class="n">${esc(p.nombre)}<small>${esc(p.codigo || p.sku || '')}${p.inventariable ? ` · Existencia: ${esc(cantidad(p.stock, p.unidad))}` : ''}</small></span>
      <b>${esc(dinero(p.precio))}${esGranel(p.unidad) ? `<small>/${esc(p.unidad)}</small>` : ''}</b></button>`).join('') : '<div class="vacio">Sin resultados</div>';
    $('.lista-busqueda .sel', raiz)?.scrollIntoView({ block: 'nearest' });
  };
  modal({
    titulo: 'Buscar producto', ancho: 640,
    cuerpo: `<input class="buscador-grande" type="search" placeholder="Nombre, código o SKU" value="${esc(q)}" autofocus><div class="lista-busqueda"></div>`,
    alAbrir: (raiz, cerrar) => {
      const inp = $('input', raiz);
      pintar(raiz);
      inp.addEventListener('input', debounce(() => { lista = inp.value.trim() ? buscarTexto(inp.value) : catalogo.productos.slice(0, 60); sel = 0; pintar(raiz); }, 120));
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, lista.length - 1); pintar(raiz); }
        if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); pintar(raiz); }
        if (e.key === 'Enter') { e.preventDefault(); if (lista[sel]) { cerrar(); agregar(lista[sel], esGranel(lista[sel].unidad) ? null : 1); } }
      });
      $('.lista-busqueda', raiz).addEventListener('click', (e) => {
        const b = e.target.closest('.res');
        if (!b) return;
        const p = lista[Number(b.dataset.i)];
        cerrar();
        agregar(p, esGranel(p.unidad) ? null : 1);
      });
    },
  }).then(() => enfocar());
}

function pedirPeso(prod, { linea = null } = {}) {
  let modo = 'peso';
  const rapidos = prod.unidad === 'kg' ? [0.25, 0.5, 0.75, 1, 1.5, 2] : prod.unidad === 'l' ? [0.5, 1, 2, 5] : [100, 250, 500, 1000];
  const dineroRapidos = [10, 20, 30, 50, 100, 200];
  modal({
    titulo: `${prod.emoji || '⚖️'} ${prod.nombre}`, ancho: 440,
    cuerpo: `<p class="muted">${esc(dinero(prod.precio))} por ${esc(prod.unidad)}${prod.plu ? ` · PLU ${esc(prod.plu)}` : ''}</p>
      <div class="tabs pequenas"><button type="button" class="activo" data-modo="peso">⚖️ Por peso</button><button type="button" data-modo="dinero">💵 Por $ importe</button></div>
      <input class="cantidad-grande" inputmode="decimal" autocomplete="off" value="${linea ? esc(String(linea.cantidad)) : ''}" autofocus>
      <div class="rapidos"></div><div class="vista-previa"></div>`,
    acciones: [{ texto: 'Cancelar', clase: 'ghost' }, {
      texto: linea ? 'Actualizar' : 'Agregar', clase: 'primary', accion: (cerrar, raiz) => {
        const c = valor(raiz);
        if (!c || c <= 0) return toast('Escribe una cantidad válida', 'error');
        cerrar();
        if (linea) cambiarCantidad(venta.lineas.indexOf(linea), c);
        else agregar(prod, c, { nuevaLinea: true });
      },
    }],
    alAbrir: (raiz) => {
      const inp = $('.cantidad-grande', raiz);
      const pintar = () => {
        $$('.tabs button', raiz).forEach((b) => b.classList.toggle('activo', b.dataset.modo === modo));
        const vals = modo === 'peso' ? rapidos : dineroRapidos;
        $('.rapidos', raiz).innerHTML = vals.map((v) => `<button type="button" class="chip" data-v="${v}">${modo === 'peso' ? esc(cantidad(v, prod.unidad)) : esc(dinero(v))}</button>`).join('');
        inp.placeholder = modo === 'peso' ? `Cantidad en ${prod.unidad}` : 'Importe en pesos';
        previa();
      };
      const previa = () => {
        const c = valor(raiz);
        $('.vista-previa', raiz).innerHTML = c > 0 ? `<b>${esc(cantidad(c, prod.unidad))}</b> = <b class="grande">${esc(dinero(c * prod.precio))}</b>` : '&nbsp;';
      };
      raiz.valorFn = () => {
        const n = Number(inp.value.replace(',', '.'));
        if (!Number.isFinite(n) || n <= 0) return 0;
        return modo === 'peso' ? r3(n) : r3(n / prod.precio);
      };
      $$('.tabs button', raiz).forEach((b) => b.addEventListener('click', () => { modo = b.dataset.modo; inp.value = ''; pintar(); inp.focus(); }));
      $('.rapidos', raiz).addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) { inp.value = b.dataset.v; previa(); $('footer .primary', raiz).click(); } });
      inp.addEventListener('input', previa);
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('footer .primary', raiz).click(); } });
      pintar();
    },
  }).then(() => enfocar());
  function valor(raiz) { return raiz.valorFn(); }
}

// ---------------- Pintado ----------------
function pintarMultiplicador() {
  const el = $('#multiplicador', vistaRaiz);
  if (el) { el.textContent = multiplicador ? `× ${multiplicador}` : ''; el.classList.toggle('oculto', !multiplicador); }
}

// ---------------- Pantalla del cliente ----------------
const canalCliente = 'BroadcastChannel' in window ? new BroadcastChannel('pos-cliente') : null;
let ultimoCobro = null;
function emitirCliente(extra = {}) {
  if (!canalCliente) return;
  try {
    const c = calcular();
    canalCliente.postMessage({
      tipo: 'venta', tienda: estado.tienda?.tienda_nombre, total: c.total, articulos: c.articulos, ahorro: c.descuento,
      cliente: venta.cliente?.nombre, puntos: venta.cliente ? r2(venta.cliente.puntos) : null,
      lineas: c.lineas.map((l) => ({ nombre: l.nombre, cantidad: cantidad(l.cantidad, l.unidad), precio: l.precio, total: l.total, promo: l.etiqueta })),
      ...extra,
    });
  } catch { /* la pantalla del cliente es opcional */ }
}
if (canalCliente) canalCliente.onmessage = (e) => { if (e.data?.tipo === 'hola') { if (ultimoCobro) canalCliente.postMessage(ultimoCobro); else emitirCliente(); } };
function abrirPantallaCliente() {
  const w = window.open('/cliente.html', 'pos-pantalla-cliente', 'popup,width=1280,height=800');
  if (!w) return toast('Permite las ventanas emergentes para abrir la pantalla del cliente', 'aviso');
  toast('Arrastra la ventana al monitor del cliente y ponla en pantalla completa (F11)');
  setTimeout(() => emitirCliente(), 800);
}

function pintarCarrito(scroll = false) {
  if (!vistaRaiz) return;
  const c = calcular();
  const cuerpo = $('#carrito', vistaRaiz);
  if (!c.lineas.length) {
    cuerpo.innerHTML = `<div class="carrito-vacio"><div>🛒</div><b>Escanea un producto para empezar</b>
      <p class="muted">o búscalo por nombre (F2). Usa <kbd>3*</kbd> antes del código para multiplicar.</p></div>`;
  } else {
    cuerpo.innerHTML = `<table class="tabla-carrito"><thead><tr><th>#</th><th>Producto</th><th class="num">Cantidad</th><th class="num">Precio</th><th class="num">Desc.</th><th class="num">Importe</th><th></th></tr></thead><tbody>
      ${c.lineas.map((l, i) => `<tr data-i="${i}" class="${i === seleccion ? 'sel' : ''} ${l.faltante ? 'falta' : ''}">
        <td class="muted">${i + 1}</td>
        <td><div class="pn">${esc(l.prod?.emoji || '')} ${esc(l.nombre)}</div>${l.etiqueta ? `<span class="badge verde">${esc(l.etiqueta)}</span>` : ''}${l.descuento_pct ? `<span class="badge ambar">-${esc(String(l.descuento_pct))}%</span>` : ''}${l.faltante ? '<span class="badge rojo">Ya no existe</span>' : ''}</td>
        <td class="num"><div class="qty">${esGranel(l.unidad) ? '' : `<button type="button" data-acc="menos" class="btn sm icono">−</button>`}
          <button type="button" data-acc="cant" class="qty-val">${esc(cantidad(l.cantidad, l.unidad))}</button>
          ${esGranel(l.unidad) ? '<button type="button" data-acc="cant" class="btn sm icono" title="Pesar">⚖️</button>' : `<button type="button" data-acc="mas" class="btn sm icono">+</button>`}</div></td>
        <td class="num">${esc(dinero(l.precio))}${esGranel(l.unidad) ? `<small class="muted">/${esc(l.unidad)}</small>` : ''}</td>
        <td class="num ${l.descuento ? 'verde' : 'muted'}">${l.descuento ? `-${esc(dinero(l.descuento))}` : '—'}</td>
        <td class="num b">${esc(dinero(l.total))}</td>
        <td><button type="button" data-acc="quitar" class="btn sm icono ghost" title="Quitar (Supr)">🗑</button></td></tr>`).join('')}
      </tbody></table>`;
    if (scroll) $('tr.sel', cuerpo)?.scrollIntoView({ block: 'nearest' });
  }
  $('#t-articulos', vistaRaiz).textContent = cantidad(c.articulos, 'pz');
  $('#t-subtotal', vistaRaiz).textContent = dinero(c.subtotal);
  $('#t-descuento', vistaRaiz).textContent = c.descuento ? `-${dinero(c.descuento)}` : dinero(0);
  $('#t-iva', vistaRaiz).textContent = dinero(c.impuestos);
  $('#t-total', vistaRaiz).textContent = dinero(c.total);
  $('#fila-descuento', vistaRaiz).classList.toggle('ahorro', c.descuento > 0);
  $('#btn-cobrar', vistaRaiz).disabled = !c.lineas.length;
  const cli = $('#cliente-actual', vistaRaiz);
  cli.innerHTML = venta.cliente
    ? `<b>👤 ${esc(venta.cliente.nombre)}</b><small>${esc(String(r2(venta.cliente.puntos)))} pts${venta.cliente.limite_credito > 0 ? ` · crédito disp. ${esc(dinero(venta.cliente.limite_credito - venta.cliente.saldo))}` : ''}</small>`
    : '<span class="muted">Público en general</span>';
  $('#desc-global', vistaRaiz).textContent = venta.descuento_pct ? `Descuento general ${venta.descuento_pct}%` : '';
  pintarMultiplicador();
  ultimoCobro = null;
  emitirCliente();
}

function pintarGrid() {
  const cats = $('#categorias', vistaRaiz);
  cats.innerHTML = `<button type="button" class="chip ${categoriaActiva === 'fav' ? 'activo' : ''}" data-cat="fav">⭐ Favoritos</button>` +
    catalogo.categorias.map((c) => `<button type="button" class="chip ${String(categoriaActiva) === String(c.id) ? 'activo' : ''}" data-cat="${c.id}">${esc(c.emoji)} ${esc(c.nombre)}</button>`).join('');
  const prods = catalogo.productos.filter((p) => (categoriaActiva === 'fav' ? p.favorito : p.categoria_id === Number(categoriaActiva))).slice(0, 80);
  $('#grid-productos', vistaRaiz).innerHTML = prods.length ? prods.map((p) => `<button type="button" class="tile" data-id="${p.id}" style="--c:${esc(catalogo.categorias.find((c) => c.id === p.categoria_id)?.color || '#64748b')}">
      <span class="em">${esc(p.emoji || '📦')}</span><span class="n">${esc(p.nombre)}</span>
      <span class="p">${esc(dinero(p.precio))}${esGranel(p.unidad) ? `<small>/${esc(p.unidad)}</small>` : ''}</span>
      ${p.inventariable && p.stock <= 0 ? '<span class="agotado">Agotado</span>' : ''}</button>`).join('')
    : `<div class="muted" style="padding:14px">${categoriaActiva === 'fav' ? 'Marca productos como favoritos para tenerlos a la mano.' : 'Sin productos en esta categoría.'}</div>`;
}

function pintarTurno() {
  const el = $('#estado-turno', vistaRaiz);
  if (!el) return;
  if (turno?.turno) {
    const cj = turno.cajon;
    el.innerHTML = `<span class="punto verde"></span> ${esc(turno.turno.caja)} abierta · ${esc(turno.turno.usuario || '')}
      <button type="button" class="btn sm ghost" id="ver-cajon" title="Billetes y monedas que debería haber">🗃 Cajón ${esc(dinero(turno.efectivo_esperado))}</button>
      ${cj?.retiro ? `<button type="button" class="badge rojo btn-badge" id="hacer-retiro" title="El efectivo pasó el tope de ${esc(dinero(cj.tope))}">💰 Haz un retiro de ${esc(dinero(cj.retiro.monto))}</button>` : ''}
      ${cj?.poco_cambio?.length ? `<span class="badge ambar" title="Denominaciones con menos de 3 piezas">🪙 Poco cambio: ${esc(cj.poco_cambio.slice(0, 4).map((p) => fmtDen(p.valor)).join(', '))}</span>` : ''}`;
    $('#ver-cajon', el).onclick = verCajon;
    const r = $('#hacer-retiro', el);
    if (r) r.onclick = hacerRetiro;
  } else {
    el.innerHTML = `<span class="punto rojo"></span> ${esc(estado.caja)} cerrada <button type="button" class="btn sm primary" id="abrir-caja">Abrir caja</button>`;
    $('#abrir-caja', el).onclick = abrirCaja;
  }
  const cola = leerCola();
  $('#estado-cola', vistaRaiz).innerHTML = cola.length ? `<span class="badge ambar">⏳ ${cola.length} venta(s) por enviar</span>` : '';
}

async function verCajon() {
  await cargarTurno();
  if (!turno?.cajon) return;
  const op = await modal({
    titulo: `🗃 Cajón en vivo · ${turno.turno.caja}`, ancho: 760,
    cuerpo: `<p class="muted">Lo que debería haber, pieza por pieza: fondo, lo que dio cada cliente, el cambio entregado, entradas y retiros.</p>
      ${cajonHtml(turno.cajon)}
      <div class="fila-cobro" style="margin-top:12px"><span>Efectivo esperado</span><b>${esc(dinero(turno.efectivo_esperado))}</b></div>
      ${turno.cajon.retiro ? `<div class="aviso-cambio">💰 Pasaste el tope de ${esc(dinero(turno.cajon.tope))}. Retiro sugerido: ${Object.entries(turno.cajon.retiro.piezas).sort((a, b) => b[0] - a[0]).map(([d, n]) => piezaHtml(Number(d), n)).join(' ')} = <b>${esc(dinero(turno.cajon.retiro.monto))}</b></div>` : ''}`,
    acciones: [{ texto: 'Cerrar', clase: 'ghost' }, ...(turno.cajon.retiro ? [{ texto: '💰 Registrar retiro', clase: 'primary', valor: 'retiro' }] : []),
      { texto: '➖ Salida', clase: '', valor: 'salida' }, { texto: '➕ Entrada', clase: '', valor: 'entrada' }],
  });
  if (op === 'retiro') await hacerRetiro();
  else if (op === 'entrada' || op === 'salida') { const r = await dialogoMovimiento(op); if (r) { turno = r; pintarTurno(); } }
  enfocar();
}

async function hacerRetiro() {
  const ret = turno?.cajon?.retiro;
  if (!ret) return;
  const r = await dialogoMovimiento('salida', { monto: ret.monto, motivo: 'Retiro parcial (sangría)', piezas: ret.piezas });
  if (r) { turno = r; pintarTurno(); }
  enfocar();
}

async function cargarTurno() {
  try { turno = await api('/turno', { query: { caja: estado.caja } }); } catch { turno = null; }
  pintarTurno();
}

async function abrirCaja() {
  const r = await dialogoAbrirCaja();
  if (r) { turno = r; pintarTurno(); enfocar(); }
}

function enfocar() {
  if (!hayModal()) $('#escaner', vistaRaiz)?.focus();
}

// ---------------- Cliente ----------------
async function elegirCliente() {
  let lista = [];
  const r = await modal({
    titulo: '👤 Cliente', ancho: 600,
    cuerpo: `<div class="toolbar"><input type="search" class="buscador-grande" placeholder="Nombre o teléfono" autofocus></div><div class="lista-busqueda"></div>`,
    acciones: [
      ...(venta.cliente ? [{ texto: 'Quitar cliente', clase: 'ghost', valor: 'quitar' }] : []),
      { texto: '+ Nuevo cliente', clase: '', valor: 'nuevo' },
    ],
    alAbrir: (raiz, cerrar) => {
      const inp = $('input', raiz);
      const buscar = debounce(async () => {
        try {
          lista = await api('/clientes', { query: { q: inp.value.trim(), limit: 20 } });
          $('.lista-busqueda', raiz).innerHTML = lista.length ? lista.map((c, i) => `<button type="button" class="res" data-i="${i}"><span class="em">👤</span>
            <span class="n">${esc(c.nombre)}<small>${esc(c.telefono || '')} · ${esc(String(r2(c.puntos)))} pts${c.saldo > 0 ? ` · debe ${esc(dinero(c.saldo))}` : ''}</small></span>
            ${c.limite_credito > 0 ? `<b><small>Crédito</small>${esc(dinero(c.limite_credito - c.saldo))}</b>` : ''}</button>`).join('') : '<div class="vacio">Sin resultados</div>';
        } catch (e) { error(e); }
      }, 200);
      inp.addEventListener('input', buscar);
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && lista[0]) { e.preventDefault(); cerrar(lista[0]); } });
      $('.lista-busqueda', raiz).addEventListener('click', (e) => { const b = e.target.closest('.res'); if (b) cerrar(lista[Number(b.dataset.i)]); });
      buscar();
    },
  });
  if (r === 'quitar') venta.cliente = null;
  else if (r === 'nuevo') {
    const nuevo = await formulario({
      titulo: 'Nuevo cliente', textoOk: 'Crear y seleccionar',
      campos: [
        { nombre: 'nombre', etiqueta: 'Nombre', requerido: true, ancho: 'completo', autofocus: true },
        { nombre: 'telefono', etiqueta: 'Teléfono (10 dígitos)', tipo: 'tel' },
        { nombre: 'email', etiqueta: 'Correo', tipo: 'email' },
      ],
      enviar: (d) => api('/clientes', { method: 'POST', body: d }),
    });
    if (nuevo?.id) venta.cliente = nuevo;
  } else if (r && r.id) venta.cliente = r;
  guardarVenta();
  pintarCarrito();
  enfocar();
}

// ---------------- Descuentos / precio ----------------
async function descuento() {
  const l = venta.lineas[seleccion];
  const max = estado.usuario.rol === 'admin' ? 100 : Number(estado.usuario.rol === 'gerente' ? estado.tienda.desc_max_gerente : estado.tienda.desc_max_cajero);
  const d = await formulario({
    titulo: '🏷️ Descuento', textoOk: 'Aplicar', ancho: 440,
    campos: [
      { nombre: 'alcance', etiqueta: 'Aplicar a', tipo: 'select', valor: l ? 'linea' : 'total', ancho: 'completo',
        opciones: [...(l ? [{ valor: 'linea', texto: `Solo: ${l.nombre}` }] : []), { valor: 'total', texto: 'Toda la venta' }] },
      { nombre: 'pct', etiqueta: 'Porcentaje %', tipo: 'number', valor: l?.descuento_pct || venta.descuento_pct || '', requerido: true, autofocus: true, ancho: 'completo',
        ayuda: `Tu límite sin autorización: ${max}%` },
    ],
  });
  if (!d) return enfocar();
  const pct = Math.min(Math.max(Number(d.pct) || 0, 0), 100);
  if (pct > max) {
    const auth = await autorizar(`Descuento de ${pct}% (tu límite es ${max}%)`, 'cambiar_precio');
    if (!auth) return enfocar();
    venta.autorizacion = auth;
  }
  if (d.alcance === 'linea' && l) l.descuento_pct = pct; else venta.descuento_pct = pct;
  guardarVenta();
  pintarCarrito();
  enfocar();
}

async function cambiarPrecio() {
  const l = venta.lineas[seleccion];
  if (!l) return toast('Selecciona un renglón', 'aviso');
  const prod = indice.porId.get(l.producto_id);
  const d = await formulario({
    titulo: `💲 Precio de ${l.nombre}`, textoOk: 'Cambiar', ancho: 420,
    campos: [{ nombre: 'precio', etiqueta: `Precio por ${l.unidad} (lista: ${dinero(prod?.precio)})`, tipo: 'number', valor: l.precio_manual ?? prod?.precio, requerido: true, autofocus: true, ancho: 'completo' }],
  });
  if (!d) return enfocar();
  if (!puede('cambiar_precio')) {
    const auth = await autorizar('Cambio de precio', 'cambiar_precio');
    if (!auth) return enfocar();
    venta.autorizacion = auth;
  }
  l.precio_manual = r2(d.precio);
  guardarVenta();
  pintarCarrito();
  enfocar();
}

// ---------------- Ventas en espera ----------------
async function ponerEnEspera() {
  if (!venta.lineas.length) return toast('No hay productos en la venta', 'aviso');
  const c = calcular();
  const etiqueta = venta.cliente?.nombre || `Venta de ${dinero(c.total)}`;
  try {
    await api('/espera', { method: 'POST', body: { etiqueta, datos: venta } });
    toast('Venta puesta en espera (F7 para recuperarla)');
    venta = nuevaVenta();
    seleccion = -1;
    guardarVenta();
    pintarCarrito();
  } catch (e) { error(e); }
  enfocar();
}
async function recuperarEspera() {
  let lista;
  try { lista = await api('/espera'); } catch (e) { return error(e); }
  if (!lista.length) return toast('No hay ventas en espera', 'aviso');
  const elegido = await modal({
    titulo: '⏸ Ventas en espera', ancho: 560,
    cuerpo: `<div class="lista-busqueda">${lista.map((e, i) => `<button type="button" class="res" data-i="${i}"><span class="em">🧺</span>
      <span class="n">${esc(e.etiqueta)}<small>${esc(String(e.datos.lineas?.length || 0))} renglones · ${esc(e.usuario)} · ${esc(new Date(`${e.fecha.replace(' ', 'T')}Z`).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }))}</small></span></button>`).join('')}</div>`,
    alAbrir: (raiz, cerrar) => $('.lista-busqueda', raiz).addEventListener('click', (ev) => { const b = ev.target.closest('.res'); if (b) cerrar(lista[Number(b.dataset.i)]); }),
  });
  if (!elegido) return enfocar();
  if (venta.lineas.length && !(await confirmar('La venta actual se pondrá en espera para recuperar la otra. ¿Continuar?'))) return enfocar();
  if (venta.lineas.length) await api('/espera', { method: 'POST', body: { etiqueta: venta.cliente?.nombre || `Venta de ${dinero(calcular().total)}`, datos: venta } }).catch(error);
  await api(`/espera/${elegido.id}`, { method: 'DELETE' }).catch(() => {});
  venta = { ...nuevaVenta(), ...elegido.datos, uid: uid() };
  seleccion = venta.lineas.length - 1;
  guardarVenta();
  pintarCarrito();
  enfocar();
}

// ---------------- Cotizaciones ----------------
async function cotizarVenta() {
  if (!venta.lineas.length) return toast('Agrega productos para cotizar', 'aviso');
  const d = await formulario({
    titulo: '📝 Guardar cotización', textoOk: 'Guardar e imprimir', ancho: 460,
    campos: [
      { nombre: 'cliente_nombre', etiqueta: 'Cliente', valor: venta.cliente?.nombre || '', placeholder: 'Nombre o empresa (opcional)', ancho: 'completo' },
      { nombre: 'vigencia_dias', etiqueta: 'Vigencia (días)', tipo: 'number', valor: 15 },
      { nombre: 'notas', etiqueta: 'Notas', placeholder: 'Ej. Entrega a domicilio' },
    ],
  });
  if (!d) return enfocar();
  const q = await api('/cotizaciones', { method: 'POST', body: {
    ...d, cliente_id: venta.cliente?.id, descuento_pct: venta.descuento_pct || 0,
    items: venta.lineas.map((l) => ({ producto_id: l.producto_id, cantidad: l.cantidad, descuento_pct: l.descuento_pct || 0, precio_manual: l.precio_manual })),
  } });
  imprimirCotizacion(q);
  toast(`Cotización ${q.folio} guardada por ${dinero(q.total)}`);
  if (await confirmar('¿Vaciar la venta actual? La cotización queda guardada para cobrarla después.', { textoOk: 'Sí, vaciar' })) {
    venta = nuevaVenta(); seleccion = -1; guardarVenta(); pintarCarrito();
  }
  enfocar();
}

async function abrirCotizaciones() {
  const lista = await api('/cotizaciones');
  if (!lista.length) { toast('No hay cotizaciones abiertas', 'aviso'); return enfocar(); }
  const elegido = await modal({
    titulo: '📂 Cotizaciones abiertas', ancho: 600,
    cuerpo: `<div class="lista-busqueda">${lista.map((q, i) => `<button type="button" class="res" data-i="${i}"><span class="em">📝</span>
      <span class="n">${esc(q.folio)} · ${esc(q.cliente_nombre || 'Sin nombre')}<small>${esc(dinero(q.total))} · ${esc(q.usuario)} · vence ${esc(q.vigencia)}${q.vencida ? ' (vencida)' : ''}</small></span></button>`).join('')}</div>`,
    alAbrir: (raiz, cerrar) => $('.lista-busqueda', raiz).addEventListener('click', (ev) => { const b = ev.target.closest('.res'); if (b) cerrar(lista[Number(b.dataset.i)]); }),
  });
  if (!elegido) return enfocar();
  const q = await api(`/cotizaciones/${elegido.id}`);
  const op = await modal({
    titulo: `📝 ${q.folio}`, ancho: 480,
    cuerpo: `<p><b>${esc(q.cliente_nombre || 'Sin nombre')}</b> · ${esc(dinero(q.total))} · ${esc(String(q.datos.resumen.lineas.length))} productos</p>
      <p class="muted">Al cargarla, los precios se recalculan con los de hoy.</p>`,
    acciones: [
      { texto: 'Cancelar cotización', clase: 'ghost peligro', valor: 'cancelar' },
      { texto: '🖨 Reimprimir', clase: '', valor: 'imprimir' },
      { texto: '🛒 Cargar para cobrar', clase: 'primary', valor: 'cargar' },
    ],
  });
  if (op === 'imprimir') imprimirCotizacion(q);
  else if (op === 'cancelar') {
    if (await confirmar(`¿Cancelar la cotización ${q.folio}?`, { peligro: true })) { await api(`/cotizaciones/${q.id}/cancelar`, { method: 'POST' }); toast('Cotización cancelada', 'aviso'); }
  } else if (op === 'cargar') {
    if (venta.lineas.length && !(await confirmar('Se reemplazará la venta actual. ¿Continuar?'))) return enfocar();
    venta = nuevaVenta();
    venta.cotizacion_id = q.id;
    venta.descuento_pct = q.datos.descuento_pct || 0;
    for (const it of q.datos.items) {
      const p = indice.porId.get(Number(it.producto_id));
      if (!p) continue;
      venta.lineas.push({ key: uid(), producto_id: p.id, nombre: p.nombre, unidad: p.unidad, cantidad: it.cantidad, descuento_pct: it.descuento_pct || 0 });
    }
    if (q.cliente_id) venta.cliente = (await api(`/clientes/${q.cliente_id}`).catch(() => null)) || null;
    seleccion = venta.lineas.length - 1;
    guardarVenta();
    pintarCarrito();
    toast(`Cotización ${q.folio} cargada: cóbrala con F12`);
  }
  enfocar();
}

async function cancelarVentaActual() {
  if (!venta.lineas.length) return;
  if (!(await confirmar('¿Cancelar la venta en curso y vaciar el carrito?', { peligro: true, textoOk: 'Vaciar' }))) return enfocar();
  venta = nuevaVenta();
  seleccion = -1;
  guardarVenta();
  pintarCarrito();
  enfocar();
}

// ---------------- Cobro ----------------
function billetesSugeridos(total) {
  const res = new Set([Math.ceil(total)]);
  for (const b of [20, 50, 100, 200, 500, 1000]) {
    const v = Math.ceil(total / b) * b;
    if (v >= total) res.add(v);
  }
  return [...res].sort((a, b) => a - b).slice(0, 6);
}

async function cobrar() {
  const c = calcular();
  if (!c.lineas.length) return;
  if (c.lineas.some((l) => l.faltante)) return toast('Quita los productos que ya no existen', 'error');
  if (!turno?.turno && estado.tienda.requerir_turno === '1' && estado.enLinea) {
    toast(`Primero abre la ${estado.caja}`, 'aviso');
    return abrirCaja();
  }
  const pagos = [];
  let metodo = 'efectivo';
  const cli = venta.cliente;
  const metodos = [
    ['efectivo', '💵', 'Efectivo', 'F1'], ['tarjeta', '💳', 'Tarjeta', 'F2'], ['transferencia', '🏦', 'Transferencia', 'F3'], ['vales', '🎟️', 'Vales', 'F4'],
    ...(cli && cli.limite_credito > 0 ? [['credito', '📒', 'Crédito', 'F5']] : []),
    ...(cli && cli.puntos > 0 ? [['puntos', '⭐', 'Puntos', 'F6']] : []),
  ];
  const pagado = () => r2(pagos.reduce((s, p) => s + p.monto, 0));
  const falta = () => r2(Math.max(c.total - pagado(), 0));
  let recibidos = {}; // billetes tocados en el pago actual: { valor: cantidad }
  const denPagos = {}; // billetes de los pagos en efectivo ya agregados
  let denDesconocido = false; // algún pago en efectivo se tecleó sin tocar billetes
  let cambioFinal = 0;
  // Lo que hay en el cajón + lo que el cliente acaba de dar: con eso se arma el cambio.
  const disponible = () => {
    if (!turno?.cajon) return null;
    const d = { ...turno.cajon.piezas };
    for (const o of [denPagos, recibidos]) for (const [k, n] of Object.entries(o)) d[k] = (d[k] || 0) + n;
    return d;
  };

  const resultado = await modal({
    titulo: 'Cobrar', ancho: 720, clase: 'modal-cobro',
    cuerpo: `<div class="cobro">
      <div class="cobro-izq">
        <div class="metodos">${metodos.map(([m, ico, n, k]) => `<button type="button" data-m="${m}"><span>${ico}</span>${n}<kbd>${k}</kbd></button>`).join('')}</div>
        <label class="field"><span id="etq-monto">Recibido</span><input id="monto" class="cantidad-grande" inputmode="decimal" autocomplete="off" autofocus></label>
        <label class="field oculto" id="campo-ref"><span>Referencia / últimos 4 dígitos</span><input id="ref" autocomplete="off" maxlength="40"></label>
        <div class="rapidos" id="billetes"></div>
        <div class="recibidos" id="recibidos"></div>
        <div id="info-metodo" class="muted"></div>
        <div id="info-transferencia"></div>
        <button type="button" class="btn" id="agregar-pago">+ Agregar este pago (pago mixto)</button>
      </div>
      <div class="cobro-der">
        <div class="etq">Total a pagar</div><div class="total-grande">${esc(dinero(c.total))}</div>
        <div id="lista-pagos"></div>
        <div class="fila-cobro"><span>Pagado</span><b id="c-pagado">${esc(dinero(0))}</b></div>
        <div class="fila-cobro falta"><span>Falta</span><b id="c-falta">${esc(dinero(c.total))}</b></div>
        <div class="fila-cobro cambio"><span>Cambio</span><b id="c-cambio">${esc(dinero(0))}</b></div>
        <div id="c-desglose"></div>
        <label class="check"><input type="checkbox" id="imprimir" ${localStorage.getItem('pos_auto_imprimir') !== '0' ? 'checked' : ''}> Imprimir ticket</label>
      </div></div>`,
    acciones: [{ texto: 'Cancelar (Esc)', clase: 'ghost' }, { texto: 'Cobrar (Enter)', clase: 'success lg', accion: (cerrar, raiz) => finalizar(cerrar, raiz) }],
    alAbrir: (raiz) => {
      const inp = $('#monto', raiz);
      const ref = $('#ref', raiz);
      const pintarRecibidos = () => {
        $('#recibidos', raiz).innerHTML = metodo !== 'efectivo' ? '' : `${listaDenominaciones().filter((d) => d >= 1).map((d) => chipDenominacion(d, {
          extra: recibidos[d] ? `<span class="n">×${recibidos[d]}</span>` : '', atributos: 'title="Toca por cada billete o moneda que te dio el cliente"' })).join('')}
          ${Object.keys(recibidos).length ? '<button type="button" class="btn sm ghost limpiar" data-limpiar>Limpiar</button>' : ''}`;
      };
      const actualizar = () => {
        $$('.metodos button', raiz).forEach((b) => b.classList.toggle('activo', b.dataset.m === metodo));
        $('#etq-monto', raiz).textContent = metodo === 'efectivo' ? 'Recibido en efectivo' : `Monto con ${nombreMetodo(metodo).toLowerCase()}`;
        $('#campo-ref', raiz).classList.toggle('oculto', !['tarjeta', 'transferencia', 'vales'].includes(metodo));
        $('#billetes', raiz).innerHTML = metodo === 'efectivo'
          ? billetesSugeridos(falta()).map((b, i) => `<button type="button" class="chip" data-v="${b}">${i === 0 ? 'Exacto ' : ''}${esc(dinero(b))}</button>`).join('') : '';
        let info = '';
        if (metodo === 'credito') info = `Crédito disponible: ${dinero(cli.limite_credito - cli.saldo)}`;
        if (metodo === 'puntos') info = `Puntos: ${r2(cli.puntos)} = ${dinero(cli.puntos * (Number(estado.tienda.puntos_valor) || 1))}`;
        $('#info-metodo', raiz).textContent = info;
        const t = estado.tienda;
        const transf = metodo === 'transferencia' && t.pago_clabe ? { clabe: t.pago_clabe, banco: t.pago_banco, titular: t.pago_titular } : null;
        $('#info-transferencia', raiz).innerHTML = transf ? `<div class="transf">${svgQr(`CLABE ${transf.clabe}${transf.banco ? ` ${transf.banco}` : ''}${transf.titular ? ` ${transf.titular}` : ''}`, { tam: 120, margen: 2 })}
          <div><b>Datos para transferir</b><div class="clabe">${esc(transf.clabe.replace(/(\d{3})(\d{3})(\d{11})(\d)/u, '$1 $2 $3 $4'))}</div>
          <small>${esc([transf.banco, transf.titular].filter(Boolean).join(' · '))}</small><small>También se ven en la pantalla del cliente.</small></div></div>` : '';
        const recibido = Number(inp.value.replace(',', '.')) || 0;
        const totalPagado = r2(pagado() + recibido);
        $('#lista-pagos', raiz).innerHTML = pagos.map((p, i) => `<div class="fila-cobro pago"><span>${esc(nombreMetodo(p.metodo))}${p.referencia ? ` (${esc(p.referencia)})` : ''}</span>
          <b>${esc(dinero(p.monto))} <button type="button" class="btn sm ghost" data-quitar="${i}">✕</button></b></div>`).join('');
        $('#c-pagado', raiz).textContent = dinero(totalPagado);
        $('#c-falta', raiz).textContent = dinero(Math.max(c.total - totalPagado, 0));
        const efectivo = r2(pagos.filter((p) => p.metodo === 'efectivo').reduce((s, p) => s + p.monto, 0) + (metodo === 'efectivo' ? recibido : 0));
        const cambio = totalPagado > c.total ? Math.min(r2(totalPagado - c.total), efectivo) : 0;
        $('#c-cambio', raiz).textContent = dinero(cambio);
        $('.fila-cobro.cambio', raiz).classList.toggle('activo', cambio > 0);
        cambioFinal = cambio;
        $('#c-desglose', raiz).innerHTML = desgloseHtml(cambio, { disponible: disponible() }) + sugerenciaMonedas(c.total, efectivo, cambio);
        emitirCliente({ pagado: totalPagado, cambio, transferencia: transf });
        pintarRecibidos();
      };
      const elegir = (m) => {
        metodo = m;
        recibidos = {};
        inp.value = m === 'efectivo' ? '' : String(falta() || '');
        if (m === 'puntos') inp.value = String(Math.min(falta(), r2(cli.puntos * (Number(estado.tienda.puntos_valor) || 1))));
        if (m === 'credito') inp.value = String(Math.min(falta(), r2(cli.limite_credito - cli.saldo)));
        actualizar();
        inp.select();
        inp.focus();
      };
      raiz.agregarPago = () => {
        const monto = r2(Number(inp.value.replace(',', '.')) || 0);
        if (monto <= 0) return false;
        if (metodo !== 'efectivo' && monto > falta() + 0.009) { toast('Ese pago es mayor a lo que falta', 'error'); return false; }
        pagos.push({ metodo, monto, referencia: ref.value.trim() || undefined });
        if (metodo === 'efectivo') {
          const tocado = r2(Object.entries(recibidos).reduce((s, [v, n]) => s + Number(v) * n, 0));
          if (Object.keys(recibidos).length && Math.abs(tocado - monto) < 0.01) {
            for (const [k, n] of Object.entries(recibidos)) denPagos[k] = (denPagos[k] || 0) + n;
          } else denDesconocido = true;
        }
        recibidos = {};
        inp.value = '';
        ref.value = '';
        if (falta() > 0) elegir(metodo === 'efectivo' ? 'tarjeta' : 'efectivo');
        actualizar();
        return true;
      };
      $$('.metodos button', raiz).forEach((b) => b.addEventListener('click', () => elegir(b.dataset.m)));
      $('#billetes', raiz).addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) { inp.value = b.dataset.v; actualizar(); $('footer .success', raiz).click(); } });
      $('#recibidos', raiz).addEventListener('click', (e) => {
        if (e.target.closest('[data-limpiar]')) { recibidos = {}; inp.value = ''; actualizar(); inp.focus(); return; }
        const b = e.target.closest('[data-den]');
        if (!b) return;
        const d = Number(b.dataset.den);
        recibidos[d] = (recibidos[d] || 0) + 1;
        inp.value = String(r2(Object.entries(recibidos).reduce((s, [v, n]) => s + Number(v) * n, 0)));
        actualizar();
        $(`#recibidos [data-den="${d}"]`, raiz)?.classList.add('golpe');
      });
      inp.addEventListener('keydown', () => { recibidos = {}; }, true);
      $('#lista-pagos', raiz).addEventListener('click', (e) => {
        const b = e.target.closest('[data-quitar]');
        if (!b) return;
        const [quitado] = pagos.splice(Number(b.dataset.quitar), 1);
        if (quitado?.metodo === 'efectivo') { for (const k of Object.keys(denPagos)) delete denPagos[k]; denDesconocido = pagos.some((p) => p.metodo === 'efectivo'); }
        actualizar();
      });
      $('#agregar-pago', raiz).addEventListener('click', () => { raiz.agregarPago(); inp.focus(); });
      inp.addEventListener('input', actualizar);
      $('#imprimir', raiz).addEventListener('change', (e) => localStorage.setItem('pos_auto_imprimir', e.target.checked ? '1' : '0'));
      raiz.addEventListener('keydown', (e) => {
        const k = /^F([1-6])$/u.exec(e.key);
        if (k && metodos[Number(k[1]) - 1]) { e.preventDefault(); elegir(metodos[Number(k[1]) - 1][0]); }
        if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') { e.preventDefault(); $('footer .success', raiz).click(); }
      });
      elegir('efectivo');
    },
  });

  async function finalizar(cerrar, raiz) {
    const inp = $('#monto', raiz);
    if (Number(inp.value.replace(',', '.')) > 0) {
      if (!raiz.agregarPago()) return;
    }
    if (!pagos.length && c.total === 0) pagos.push({ metodo: 'efectivo', monto: 0.01 });
    if (falta() > 0.009) { toast(`Falta por pagar ${dinero(falta())}`, 'error'); inp.focus(); return; }
    const cuerpo = {
      uid: venta.uid, caja: estado.caja, cliente_id: venta.cliente?.id, descuento_pct: venta.descuento_pct || 0,
      items: venta.lineas.map((l) => ({ producto_id: l.producto_id, cantidad: l.cantidad, descuento_pct: l.descuento_pct || 0, precio_manual: l.precio_manual })),
      pagos: pagos.map((p) => ({ metodo: p.metodo, monto: p.monto, referencia: p.referencia })),
      cotizacion_id: venta.cotizacion_id || undefined,
    };
    // Billetes que dio el cliente y cambio que se le entrega: alimentan el cajón en vivo.
    if (pagos.some((p) => p.metodo === 'efectivo')) {
      if (!denDesconocido && Object.keys(denPagos).length) cuerpo.den_recibido = { ...denPagos };
      if (cambioFinal > 0) {
        const d = desglose(cambioFinal, listaDenominaciones(), disponible());
        if (d.exacto && !d.sobra) cuerpo.den_cambio = aObjeto(d.piezas);
      }
    }
    const imprimir = $('#imprimir', raiz).checked;
    try {
      const r = await conAutorizacion((auth) => api('/ventas', { method: 'POST', body: { ...cuerpo, autorizacion: auth || venta.autorizacion || undefined } }),
        'Esta venta requiere autorización', 'cambiar_precio');
      if (!r) return;
      cerrar(true);
      ventaTerminada(r.venta, imprimir);
    } catch (e) {
      if (e instanceof ErrorApi && e.status === 0) {
        encolar({ ...cuerpo, offline: true, fecha: new Date().toISOString().replace('T', ' ').slice(0, 19), autorizacion: venta.autorizacion || undefined });
        cerrar(true);
        const provisional = { ...c, uid: cuerpo.uid, folio: 'PENDIENTE', items: c.lineas.map((l) => ({ nombre: l.nombre, cantidad: l.cantidad, unidad: l.unidad, precio: l.precio, descuento: l.descuento, total: l.total, iva: l.prod.iva, promocion: l.etiqueta })),
          pagos, cambio: r2(Math.max(pagado() - c.total, 0)), cajero: estado.usuario.nombre, cliente: venta.cliente?.nombre };
        ventaTerminada(provisional, imprimir, true);
        return;
      }
      if (e instanceof ErrorApi && e.data.requiere_turno) { cerrar(false); toast(e.message, 'aviso'); return abrirCaja(); }
      throw e;
    }
  }
  if (!resultado) enfocar();
}

function ventaTerminada(v, imprimir, pendiente = false) {
  const gracias = { tipo: 'gracias', tienda: estado.tienda?.tienda_nombre, total: v.total, cambio: v.cambio, ahorro: v.descuento, ticket: !pendiente && v.uid ? urlTicket(v) : null };
  // Descuenta existencias localmente para que la caja vea el stock al momento.
  for (const l of venta.lineas) { const p = indice.porId.get(l.producto_id); if (p && p.inventariable) p.stock = r3(p.stock - l.cantidad); }
  venta = nuevaVenta();
  seleccion = -1;
  guardarVenta();
  pintarCarrito();
  pintarGrid();
  if (!pendiente) localStorage.setItem(CLAVE_ULTIMA, JSON.stringify(v));
  ultimoCobro = gracias;
  canalCliente?.postMessage(gracias);
  setTimeout(() => { if (ultimoCobro === gracias) ultimoCobro = null; }, 12_000);
  if (imprimir) imprimirTicket(v);
  if (!pendiente) cargarTurno();
  modal({
    titulo: pendiente ? '⏳ Venta guardada sin conexión' : `✅ Venta ${v.folio}`, ancho: 460, clase: 'modal-exito',
    cuerpo: `<div class="exito">${v.cambio > 0 ? `<div class="etq">Cambio</div><div class="cambio-grande">${esc(dinero(v.cambio))}</div>${cambioRegistrado(v)}` : `<div class="etq">Total</div><div class="cambio-grande neutro">${esc(dinero(v.total))}</div>`}
      ${v.descuento > 0 ? `<p class="ahorro">El cliente ahorró ${esc(dinero(v.descuento))}</p>` : ''}
      ${v.puntos_ganados > 0 ? `<p class="muted">+${esc(String(v.puntos_ganados))} puntos para ${esc(v.cliente || '')}</p>` : ''}
      ${pendiente ? '<p class="muted">Se enviará al servidor en cuanto vuelva internet.</p>' : ''}</div>`,
    acciones: [
      ...(pendiente ? [] : [{ texto: '💬 WhatsApp', clase: '', accion: () => whatsapp(v) }, { texto: '📱 QR', clase: '', accion: () => qrTicket(v) }]),
      { texto: '🖨 Imprimir', clase: '', accion: () => imprimirTicket(v) },
      { texto: 'Nueva venta (Enter)', clase: 'primary', valor: true },
    ],
    alAbrir: (raiz, cerrar) => {
      setTimeout(() => $('footer .primary', raiz)?.focus(), 60);
      // Enter cierra; si la cajera empieza a escanear el siguiente producto, se cierra y el código va al escáner.
      const tecla = (e) => {
        const quitar = () => document.removeEventListener('keydown', tecla, true);
        if (!document.body.contains(raiz) || raiz.parentElement?.classList.contains('fuera')) { quitar(); return; }
        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); quitar(); cerrar(true); return; }
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault(); e.stopPropagation();
          quitar();
          cerrar(true);
          const inp = $('#escaner', vistaRaiz);
          if (inp) { inp.value += e.key; inp.focus(); }
        }
      };
      document.addEventListener('keydown', tecla, true);
    },
  }).then(() => enfocar());
}

/** Desglose del cambio tal como se registró (o el sugerido si la venta no lo trae). */
function cambioRegistrado(v) {
  let d = null;
  try { d = typeof v.den_cambio === 'string' ? JSON.parse(v.den_cambio) : v.den_cambio; } catch { d = null; }
  if (!d || !Object.keys(d).length) return desgloseHtml(v.cambio);
  const piezas = Object.entries(d).map(([k, n]) => ({ valor: Number(k), n: Number(n) })).sort((a, b) => b.valor - a.valor);
  return `<div class="desglose">${piezas.map((p) => piezaHtml(p.valor, p.n)).join('')}</div>`;
}

/**
 * Sugerencia para dar menos monedas: si el cliente agrega lo que sobra del total sobre $5 o $10,
 * el cambio sale redondo. Ej. total $87, paga $100 → cambio $13 (3 piezas); con $2 más → $15 (2 piezas).
 */
function sugerenciaMonedas(total, efectivo, cambio) {
  if (!(cambio > 0) || !(efectivo > 0)) return '';
  const piezas = (m) => desglose(m).piezas.reduce((s, p) => s + p.n, 0);
  const actual = piezas(cambio);
  if (actual < 3) return '';
  let mejor = null;
  for (const base of [5, 10, 20]) {
    const extra = r2((Math.round(cambio * 100) % (base * 100)) / 100);
    if (!(extra > 0)) continue;
    // Lo que le falta al cambio para llegar al siguiente múltiplo de $5, $10 o $20.
    const pide = r2(base - extra);
    const nuevo = r2(cambio + pide);
    const n = piezas(nuevo);
    if (n < actual && (!mejor || pide < mejor.pide)) mejor = { pide, nuevo, n };
  }
  if (!mejor) return '';
  return `<div class="tip-cambio">💡 Si el cliente te da <b>${esc(dinero(mejor.pide))}</b> más, le regresas <b>${esc(dinero(mejor.nuevo))}</b> (${mejor.n} ${mejor.n === 1 ? 'pieza' : 'piezas'} en vez de ${actual}).</div>`;
}

function qrTicket(v) {
  return modal({
    titulo: `📱 Ticket digital ${v.folio}`, ancho: 380,
    cuerpo: `<div class="qr-grande">${svgQr(urlTicket(v), { tam: 260 })}<p>Pide al cliente que lo escanee con la cámara de su celular.</p></div>`,
    acciones: [{ texto: 'Listo', clase: 'primary', valor: true }],
  });
}

async function whatsapp(v) {
  const d = await formulario({
    titulo: '💬 Enviar ticket por WhatsApp', textoOk: 'Abrir WhatsApp', ancho: 420,
    campos: [{ nombre: 'tel', etiqueta: 'Celular del cliente (10 dígitos)', tipo: 'tel', valor: v.cliente_telefono || '', requerido: true, autofocus: true, ancho: 'completo' }],
  });
  if (!d) return;
  if (String(d.tel).replace(/\D/gu, '').length < 10) return toast('El número debe tener 10 dígitos', 'error');
  compartirWhatsApp(v, d.tel);
}

// ---------------- Cola sin conexión ----------------
function leerCola() { try { return JSON.parse(localStorage.getItem(CLAVE_COLA) || '[]'); } catch { return []; } }
function encolar(body) {
  const c = leerCola();
  c.push(body);
  localStorage.setItem(CLAVE_COLA, JSON.stringify(c));
  pintarTurno();
}
let sincronizando = false;
export async function sincronizarCola() {
  if (sincronizando || !navigator.onLine) return;
  const cola = leerCola();
  if (!cola.length) return;
  sincronizando = true;
  let enviadas = 0;
  try {
    while (leerCola().length) {
      const [primera, ...resto] = leerCola();
      try {
        await api('/ventas', { method: 'POST', body: primera });
        enviadas++;
      } catch (e) {
        if (e.status === 0 || e.status >= 500 || e.status === 401) break;
        const errores = JSON.parse(localStorage.getItem('pos_cola_errores') || '[]');
        errores.push({ venta: primera, error: e.message, fecha: new Date().toISOString() });
        localStorage.setItem('pos_cola_errores', JSON.stringify(errores.slice(-50)));
        toast(`Una venta sin conexión no se pudo registrar: ${e.message}`, 'error', 8000);
      }
      localStorage.setItem(CLAVE_COLA, JSON.stringify(resto));
    }
  } finally {
    sincronizando = false;
    if (enviadas) toast(`Se enviaron ${enviadas} venta(s) guardadas sin conexión`);
    if (vistaRaiz) pintarTurno();
  }
}
window.addEventListener('pos:en-linea', () => { sincronizarCola(); cargarCatalogo({ silencioso: true }).catch(() => {}); });
setInterval(() => sincronizarCola(), 30_000);

// ---------------- Cámara ----------------
async function escanearCamara() {
  if (!('BarcodeDetector' in window)) return toast('Este navegador no puede leer códigos con la cámara. Usa Chrome en Android o un lector USB.', 'aviso', 5000);
  let stream;
  let activo = true;
  await modal({
    titulo: '📷 Escanear con cámara', ancho: 520,
    cuerpo: '<video class="video-escaner" playsinline muted></video><p class="muted centro">Apunta al código de barras</p>',
    alAbrir: async (raiz, cerrar) => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        const video = $('video', raiz);
        video.srcObject = stream;
        await video.play();
        const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'] });
        const ciclo = async () => {
          if (!activo || !document.body.contains(video)) return;
          try {
            const r = await det.detect(video);
            if (r.length) { cerrar(); procesarEntrada(r[0].rawValue); return; }
          } catch { /* sigue */ }
          requestAnimationFrame(ciclo);
        };
        ciclo();
      } catch (e) { cerrar(); error(new Error('No se pudo abrir la cámara: ' + e.message)); }
    },
  });
  activo = false;
  stream?.getTracks().forEach((t) => t.stop());
  enfocar();
}

async function consultarPrecio() {
  await modal({
    titulo: '🔎 Verificador de precios', ancho: 520,
    cuerpo: '<input class="buscador-grande" placeholder="Escanea o escribe el código" autofocus><div class="verificador"></div>',
    alAbrir: (raiz) => {
      const inp = $('input', raiz);
      inp.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const v = inp.value.trim();
        const b = leerEtiquetaBascula(v);
        const p = b?.prod || indice.porCodigo.get(v) || indice.porCodigo.get(v.toLowerCase()) || buscarTexto(v)[0];
        $('.verificador', raiz).innerHTML = p ? `<div class="em">${esc(p.emoji || '📦')}</div><b>${esc(p.nombre)}</b>
          <div class="precio">${esc(dinero(p.precio))}${esGranel(p.unidad) ? `<small>/${esc(p.unidad)}</small>` : ''}</div>
          ${p.precio_mayoreo ? `<div class="badge verde">Mayoreo: ${esc(dinero(p.precio_mayoreo))} desde ${esc(cantidad(p.cantidad_mayoreo, p.unidad))}</div>` : ''}
          ${p.inventariable ? `<div class="muted">Existencia: ${esc(cantidad(p.stock, p.unidad))}</div>` : ''}` : '<div class="vacio">No encontrado</div>';
        inp.select();
      });
    },
  });
  enfocar();
}

async function menuCaja() {
  const op = await modal({
    titulo: `💰 ${estado.caja}`, ancho: 420,
    cuerpo: `<div class="menu-botones">
      <button type="button" class="btn lg" data-v="entrada">➕ Entrada de efectivo</button>
      <button type="button" class="btn lg" data-v="salida">➖ Salida / retiro de efectivo</button>
      <button type="button" class="btn lg" data-v="ultimo">🧾 Reimprimir último ticket</button>
      <button type="button" class="btn lg" data-v="corte">📋 Corte de caja</button></div>`,
    alAbrir: (raiz, cerrar) => $$('[data-v]', raiz).forEach((b) => b.addEventListener('click', () => cerrar(b.dataset.v))),
  });
  if (op === 'entrada' || op === 'salida') {
    const r = await dialogoMovimiento(op);
    if (r) { turno = r; pintarTurno(); }
  } else if (op === 'ultimo') {
    const v = JSON.parse(localStorage.getItem(CLAVE_ULTIMA) || 'null');
    if (v) imprimirTicket(v, { copia: true }); else toast('No hay ticket reciente', 'aviso');
  } else if (op === 'corte') ir('caja');
  enfocar();
}

function ayuda() {
  modal({
    titulo: '⌨️ Atajos de teclado', ancho: 560,
    cuerpo: `<table class="tabla atajos">${[
      ['Enter', 'Agregar código / cobrar si está vacío'], ['3*código', 'Multiplicar cantidad'], ['F1', 'Verificador de precios'], ['F2', 'Buscar producto'],
      ['F3', 'Cliente'], ['F4', 'Cambiar cantidad del renglón'], ['F5', 'Descuento'], ['F6', 'Poner venta en espera'], ['F7', 'Recuperar venta en espera'],
      ['F8 / Supr', 'Quitar renglón'], ['F9', 'Cambiar precio'], ['F10', 'Menú de caja (entradas, salidas, reimprimir)'], ['F12', 'Cobrar'],
      ['↑ ↓', 'Moverse entre renglones'], ['+ / −', 'Sumar o restar una pieza'], ['Ctrl+Supr', 'Vaciar venta'],
      ['Alt+H / P / I / C / R', 'Ventas, Productos, Inventario, Caja, Reportes'],
    ].map(([k, d]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(d)}</td></tr>`).join('')}</table>`,
  }).then(() => enfocar());
}

async function editarCantidadSeleccion() {
  const l = venta.lineas[seleccion];
  if (!l) return toast('Selecciona un renglón', 'aviso');
  const prod = indice.porId.get(l.producto_id);
  if (esGranel(l.unidad) && prod) return pedirPeso(prod, { linea: l });
  const d = await formulario({
    titulo: `Cantidad de ${l.nombre}`, textoOk: 'Cambiar', ancho: 380,
    campos: [{ nombre: 'c', etiqueta: 'Cantidad', tipo: 'number', valor: l.cantidad, requerido: true, autofocus: true, ancho: 'completo' }],
  });
  if (d) cambiarCantidad(seleccion, Number(d.c));
  enfocar();
}

// ---------------- Teclado ----------------
function teclado(e) {
  if (!vistaRaiz || !document.body.contains(vistaRaiz) || hayModal()) return;
  const enEscaner = e.target.id === 'escaner';
  const otroInput = !enEscaner && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName);
  const acciones = {
    F1: consultarPrecio, F2: () => dialogoBuscar($('#escaner', vistaRaiz).value.trim()), F3: elegirCliente, F4: editarCantidadSeleccion, F5: descuento,
    F6: ponerEnEspera, F7: recuperarEspera, F8: () => quitarLinea(seleccion), F9: cambiarPrecio, F10: menuCaja, F12: cobrar,
  };
  if (acciones[e.key]) { e.preventDefault(); acciones[e.key](); return; }
  if (otroInput) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); seleccion = Math.min(seleccion + 1, venta.lineas.length - 1); pintarCarrito(true); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); seleccion = Math.max(seleccion - 1, 0); pintarCarrito(true); }
  else if (e.key === 'Delete' && e.ctrlKey) { e.preventDefault(); cancelarVentaActual(); }
  else if (e.key === 'Delete' && (!enEscaner || !e.target.value)) { e.preventDefault(); quitarLinea(seleccion); }
  else if ((e.key === '+' || e.key === '-') && enEscaner && !e.target.value && venta.lineas[seleccion]) {
    e.preventDefault();
    const l = venta.lineas[seleccion];
    if (esGranel(l.unidad)) return editarCantidadSeleccion();
    cambiarCantidad(seleccion, l.cantidad + (e.key === '+' ? 1 : -1));
  } else if (!enEscaner && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
    // Cualquier tecla (p. ej. lector de código) va al escáner
    $('#escaner', vistaRaiz).focus();
  }
}

// ---------------- Render ----------------
async function render(cont) {
  cargarVentaGuardada();
  cont.innerHTML = `<div class="pos">
    <section class="pos-izq">
      <div class="pos-barra">
        <div class="escaner-caja"><span class="ico">🔍</span><span id="multiplicador" class="mult oculto"></span>
          <input id="escaner" autocomplete="off" spellcheck="false" placeholder="Escanea el código o escribe para buscar…  (F2)" aria-label="Código o búsqueda"></div>
        <button type="button" class="btn icono" id="b-camara" title="Escanear con cámara">📷</button>
        <button type="button" class="btn icono" id="b-precio" title="Verificador de precios (F1)">🔎</button>
      </div>
      <div class="estado-linea"><span id="estado-turno"></span><span id="estado-cola"></span><span class="espacio"></span><span id="desc-global" class="badge ambar"></span></div>
      <div id="carrito" class="carrito"></div>
      <div class="catalogo-rapido"><div id="categorias" class="categorias"></div><div id="grid-productos" class="grid-productos"></div></div>
    </section>
    <aside class="pos-der">
      <button type="button" id="cliente-actual" class="cliente-actual" title="Cliente (F3)"></button>
      <div class="totales">
        <div><span>Artículos</span><b id="t-articulos">0</b></div>
        <div><span>Subtotal</span><b id="t-subtotal">$0.00</b></div>
        <div id="fila-descuento"><span>Descuentos</span><b id="t-descuento">$0.00</b></div>
        <div class="muted"><span>IVA incluido</span><span id="t-iva">$0.00</span></div>
        <div class="total"><span>TOTAL</span><b id="t-total">$0.00</b></div>
      </div>
      <button type="button" class="btn success cobrar" id="btn-cobrar">Cobrar <kbd>F12</kbd></button>
      <div class="acciones-pos">
        <button type="button" class="btn" data-a="F5">🏷️ Descuento<kbd>F5</kbd></button>
        <button type="button" class="btn" data-a="F9">💲 Precio<kbd>F9</kbd></button>
        <button type="button" class="btn" data-a="F6">⏸ Espera<kbd>F6</kbd></button>
        <button type="button" class="btn" data-a="F7">▶ Recuperar<kbd>F7</kbd></button>
        <button type="button" class="btn" data-a="F10">💰 Caja<kbd>F10</kbd></button>
        <button type="button" class="btn" data-a="cotizar">📝 Cotizar</button>
        <button type="button" class="btn" data-a="cotizaciones">📂 Cotizaciones</button>
        <button type="button" class="btn" data-a="pantalla">🖥 Pantalla cliente</button>
        <button type="button" class="btn" data-a="vaciar">🗑 Vaciar</button>
      </div>
      <button type="button" class="link-ayuda" id="b-ayuda">⌨️ Atajos de teclado</button>
    </aside></div>`;
  vistaRaiz = cont;
  await cargarCatalogo();
  pintarGrid();
  pintarCarrito();
  cargarTurno().then(() => {
    if (!turno?.turno && estado.tienda.requerir_turno === '1' && navigator.onLine) abrirCaja();
  });
  sincronizarCola();

  const esc_ = $('#escaner', cont);
  esc_.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); const v = esc_.value; esc_.value = ''; procesarEntrada(v); }
  });
  $('#carrito', cont).addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-i]');
    if (!tr) return;
    const i = Number(tr.dataset.i);
    seleccion = i;
    const acc = e.target.closest('[data-acc]')?.dataset.acc;
    const l = venta.lineas[i];
    if (acc === 'mas') cambiarCantidad(i, l.cantidad + 1);
    else if (acc === 'menos') cambiarCantidad(i, l.cantidad - 1);
    else if (acc === 'quitar') quitarLinea(i);
    else if (acc === 'cant') editarCantidadSeleccion();
    else pintarCarrito();
    if (!acc || acc === 'mas' || acc === 'menos') enfocar();
  });
  $('#categorias', cont).addEventListener('click', (e) => { const b = e.target.closest('[data-cat]'); if (b) { categoriaActiva = b.dataset.cat; pintarGrid(); enfocar(); } });
  $('#grid-productos', cont).addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    if (!b) return;
    const p = indice.porId.get(Number(b.dataset.id));
    agregar(p, esGranel(p.unidad) ? null : 1);
    if (!esGranel(p.unidad)) enfocar();
  });
  $('#btn-cobrar', cont).addEventListener('click', cobrar);
  $('#cliente-actual', cont).addEventListener('click', elegirCliente);
  $('#b-camara', cont).addEventListener('click', escanearCamara);
  $('#b-precio', cont).addEventListener('click', consultarPrecio);
  $('#b-ayuda', cont).addEventListener('click', ayuda);
  $$('.acciones-pos [data-a]', cont).forEach((b) => b.addEventListener('click', () => {
    const a = b.dataset.a;
    if (a === 'vaciar') return cancelarVentaActual();
    if (a === 'cotizar') return cotizarVenta().catch(error);
    if (a === 'cotizaciones') return abrirCotizaciones().catch(error);
    if (a === 'pantalla') return abrirPantallaCliente();
    teclado({ key: a, preventDefault() {}, target: document.body });
  }));
  document.addEventListener('keydown', teclado);
  temporizador = setInterval(() => cargarCatalogo({ silencioso: true }).then(() => { if (vistaRaiz) { pintarGrid(); pintarCarrito(); } }).catch(() => {}), 5 * 60_000);
  enfocar();
  return {
    salir() {
      document.removeEventListener('keydown', teclado);
      clearInterval(temporizador);
      vistaRaiz = null;
    },
  };
}

registrarRuta('venta', { titulo: 'Vender', icono: '🛒', grupo: 'Operación', permiso: 'vender', pantallaCompleta: true, render });
export { cargarCatalogo };
