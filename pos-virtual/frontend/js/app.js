/* POS Virtual — lógica del frontend.
 * Seguridad: todo el contenido dinámico se inserta con textContent / nodos DOM
 * (nunca innerHTML con datos), por lo que nombres de productos o clientes no
 * pueden inyectar HTML/JS.
 * Dinero: se maneja en centavos enteros; el servidor es la fuente de verdad.
 */
"use strict";

const state = {
  config: { app_name: "POS Virtual", iva: "0.16", moneda: "MXN" },
  productos: [],
  categoria: "",
  carrito: new Map(), // producto_id -> { producto, cantidad }
};

// ---------------------------------------------------------------- utilidades
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** "123.45" -> 12345 (centavos) sin pasar por aritmética flotante. */
function aCentavos(valor) {
  const txt = String(valor ?? "").trim().replace(",", ".");
  const m = /^(-)?(\d*)(?:\.(\d{0,}))?$/.exec(txt);
  if (!m || (m[2] === "" && (m[3] ?? "") === "")) return NaN;
  const dec = (m[3] ?? "").padEnd(3, "0");
  let cent = Number(m[2] || "0") * 100 + Number(dec.slice(0, 2));
  if (Number(dec[2]) >= 5) cent += 1; // redondeo a medio centavo hacia arriba
  return m[1] ? -cent : cent;
}

const fmt = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
const dinero = (centavos) => fmt.format(centavos / 100);
const dineroTxt = (txt) => (txt === null || txt === undefined ? "—" : dinero(aCentavos(txt)));

function ivaPpm() {
  return Math.round(Number(state.config.iva) * 1_000_000) || 0;
}
function calcularTotales() {
  let subtotal = 0;
  for (const { producto, cantidad } of state.carrito.values()) {
    subtotal += aCentavos(producto.precio) * cantidad;
  }
  const iva = Math.floor((subtotal * ivaPpm() + 500_000) / 1_000_000);
  return { subtotal, iva, total: subtotal + iva };
}

async function api(path, opts = {}) {
  const init = { headers: { Accept: "application/json" }, ...opts };
  if (opts.body !== undefined && typeof opts.body !== "string") {
    init.body = JSON.stringify(opts.body);
    init.headers["Content-Type"] = "application/json";
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw new Error("No se pudo conectar con el servidor.");
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    let msg = `Error ${res.status}`;
    if (data && typeof data.detail === "string") msg = data.detail;
    else if (data && Array.isArray(data.detail)) {
      msg = data.detail.map((d) => `${(d.loc || []).slice(-1)[0] ?? ""}: ${d.msg}`).join(" · ");
    }
    throw new Error(msg);
  }
  return data;
}

function toast(msg, tipo = "") {
  const t = h("div", { class: `toast ${tipo}`, role: "status" }, msg);
  $("#toasts").append(t);
  setTimeout(() => t.remove(), 4000);
}

const PALETA = ["#2563eb", "#7c3aed", "#db2777", "#ea580c", "#059669", "#0891b2", "#4f46e5", "#ca8a04"];
function colorDe(texto) {
  let hsh = 0;
  for (const ch of String(texto)) hsh = (hsh * 31 + ch.codePointAt(0)) >>> 0;
  return PALETA[hsh % PALETA.length];
}
function iniciales(nombre) {
  return String(nombre).split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("");
}

// ---------------------------------------------------------------- navegación
function mostrarVista(nombre) {
  for (const tab of $$(".tab")) {
    const activa = tab.dataset.view === nombre;
    tab.classList.toggle("active", activa);
    tab.setAttribute("aria-selected", String(activa));
  }
  for (const v of $$(".view")) v.hidden = v.id !== `view-${nombre}`;
  $("#mobile-bar").classList.toggle("oculto", nombre !== "venta");
  if (nombre === "historial") cargarHistorial();
  if (nombre === "productos") cargarInventario();
  if (nombre === "resumen") cargarResumen();
  if (nombre === "venta") $("#buscar").focus();
}

// ---------------------------------------------------------------- catálogo
async function cargarProductos() {
  try {
    state.productos = await api("/api/productos");
  } catch (e) {
    toast(e.message, "error");
    state.productos = [];
  }
  renderCategorias();
  renderProductos();
}

function renderCategorias() {
  const cats = [...new Set(state.productos.map((p) => p.categoria).filter(Boolean))].sort();
  const cont = $("#categorias");
  const chip = (valor, texto) =>
    h("button", {
      type: "button",
      class: `chip${state.categoria === valor ? " active" : ""}`,
      "aria-pressed": String(state.categoria === valor),
      onclick: () => { state.categoria = valor; renderCategorias(); renderProductos(); },
    }, texto);
  cont.replaceChildren(chip("", "Todos"), ...cats.map((c) => chip(c, c)));
  $("#lista-categorias").replaceChildren(...cats.map((c) => h("option", { value: c })));
}

function productosFiltrados() {
  const q = $("#buscar").value.trim().toLowerCase();
  return state.productos.filter((p) =>
    (!state.categoria || p.categoria === state.categoria) &&
    (!q || p.nombre.toLowerCase().includes(q) || (p.codigo_barras || "") === q ||
      (p.descripcion || "").toLowerCase().includes(q)));
}

function renderProductos() {
  const lista = productosFiltrados();
  const grid = $("#productos-grid");
  if (!lista.length) {
    grid.replaceChildren(h("p", { class: "empty" }, "No hay productos que coincidan."));
    return;
  }
  grid.replaceChildren(...lista.map((p) => {
    const enCarrito = state.carrito.get(p.id)?.cantidad ?? 0;
    const disponible = p.stock - enCarrito;
    const avatar = h("span", { class: "avatar", "aria-hidden": "true" }, iniciales(p.nombre));
    avatar.style.background = colorDe(p.categoria || p.nombre);
    return h("button", {
      type: "button", class: "product", disabled: disponible <= 0,
      title: disponible <= 0 ? "Sin existencias" : `Agregar ${p.nombre}`,
      onclick: () => agregar(p),
    },
      h("span", { class: `stock${p.stock <= 5 ? " low" : ""}` }, `${p.stock} disp.`),
      avatar,
      h("span", { class: "name" }, p.nombre),
      p.descripcion ? h("span", { class: "desc" }, p.descripcion) : null,
      h("span", { class: "price" }, dineroTxt(p.precio)),
    );
  }));
}

// ---------------------------------------------------------------- carrito
function agregar(producto, delta = 1) {
  const linea = state.carrito.get(producto.id) ?? { producto, cantidad: 0 };
  const nueva = linea.cantidad + delta;
  if (nueva > producto.stock) {
    toast(`Sólo hay ${producto.stock} de «${producto.nombre}».`, "error");
    return;
  }
  if (nueva <= 0) state.carrito.delete(producto.id);
  else state.carrito.set(producto.id, { producto, cantidad: nueva });
  renderCarrito();
  renderProductos();
}

function renderCarrito() {
  const ul = $("#carrito");
  const lineas = [...state.carrito.values()];
  ul.replaceChildren(...lineas.map(({ producto: p, cantidad }) =>
    h("li", { class: "cart-item" },
      h("div", {}, h("div", { class: "name" }, p.nombre), h("div", { class: "unit" }, `${dineroTxt(p.precio)} c/u`)),
      h("div", { class: "line" }, dinero(aCentavos(p.precio) * cantidad)),
      h("div", { class: "qty" },
        h("button", { type: "button", "aria-label": `Quitar uno de ${p.nombre}`, onclick: () => agregar(p, -1) }, "−"),
        h("span", { "aria-label": "Cantidad" }, cantidad),
        h("button", { type: "button", "aria-label": `Agregar uno de ${p.nombre}`, onclick: () => agregar(p, 1) }, "+"),
      ),
      h("button", { type: "button", class: "remove", onclick: () => agregar(p, -cantidad) }, "Eliminar"),
    )));
  $("#carrito-vacio").hidden = lineas.length > 0;
  const t = calcularTotales();
  $("#t-subtotal").textContent = dinero(t.subtotal);
  $("#t-iva").textContent = dinero(t.iva);
  $("#t-total").textContent = dinero(t.total);
  $("#cobrar").disabled = lineas.length === 0;
  // Barra inferior para pantallas pequeñas
  document.body.classList.toggle("con-carrito", lineas.length > 0);
  $("#mobile-bar").hidden = lineas.length === 0;
  $("#mb-items").textContent = lineas.reduce((n, l) => n + l.cantidad, 0);
  $("#mb-total").textContent = dinero(t.total);
}

// ---------------------------------------------------------------- clientes
async function cargarClientes(seleccionar) {
  try {
    const clientes = await api("/api/clientes");
    const sel = $("#cliente");
    sel.replaceChildren(
      h("option", { value: "" }, "Público en general"),
      ...clientes.filter((c) => c.nombre !== "Público en general")
        .map((c) => h("option", { value: c.id }, c.correo ? `${c.nombre} · ${c.correo}` : c.nombre)),
    );
    if (seleccionar) sel.value = String(seleccionar);
  } catch (e) {
    toast(e.message, "error");
  }
}

function abrirModalCliente() {
  const form = $("#form-cliente");
  form.reset();
  $(".form-error", form).textContent = "";
  $("#modal-cliente").showModal();
}

async function guardarCliente(ev) {
  ev.preventDefault();
  const form = ev.target;
  const datos = Object.fromEntries(new FormData(form));
  if (!datos.nombre.trim()) {
    $(".form-error", form).textContent = "El nombre es obligatorio.";
    return;
  }
  try {
    const c = await api("/api/clientes", { method: "POST", body: datos });
    $("#modal-cliente").close();
    await cargarClientes(c.id);
    toast("Cliente registrado.", "ok");
  } catch (e) {
    $(".form-error", form).textContent = e.message;
  }
}

// ---------------------------------------------------------------- cobro
function metodoActual() {
  return $('input[name="metodo"]:checked', $("#form-pago")).value;
}

function actualizarCampos() {
  const m = metodoActual();
  for (const fs of $$(".pay-fields")) fs.hidden = fs.dataset.metodo !== m;
  $("#pago-error").textContent = "";
  const primero = $(`.pay-fields[data-metodo="${m}"] input`);
  if (primero) primero.focus();
}

function actualizarCambio() {
  const { total } = calcularTotales();
  const recibido = aCentavos($("#form-pago").recibido.value);
  const cambio = Number.isNaN(recibido) ? 0 : recibido - total;
  const el = $("#pago-cambio");
  el.textContent = cambio >= 0 ? dinero(cambio) : `Faltan ${dinero(-cambio)}`;
  el.style.color = cambio >= 0 ? "" : "var(--danger)";
}

function abrirCobro() {
  if (!state.carrito.size) return;
  const form = $("#form-pago");
  form.reset();
  const { total } = calcularTotales();
  $("#pago-total").textContent = dinero(total);
  // Billetes sugeridos
  const sugerencias = [total];
  for (const b of [5000, 10000, 20000, 50000, 100000]) {
    const v = Math.ceil(total / b) * b;
    if (v > total && !sugerencias.includes(v)) sugerencias.push(v);
  }
  $("#quick-cash").replaceChildren(...sugerencias.slice(0, 5).map((v, i) =>
    h("button", {
      type: "button", class: "btn ghost small",
      onclick: () => { form.recibido.value = (v / 100).toFixed(2); actualizarCambio(); },
    }, i === 0 ? "Exacto" : dinero(v))));
  actualizarCampos();
  actualizarCambio();
  $("#modal-pago").showModal();
  form.recibido.focus();
}

function datosPago() {
  const f = $("#form-pago");
  const m = metodoActual();
  const v = (n) => f[n].value.trim();
  switch (m) {
    case "efectivo": {
      const rec = aCentavos(v("recibido"));
      if (Number.isNaN(rec)) throw new Error("Indica el efectivo recibido.");
      if (rec < calcularTotales().total) throw new Error("El efectivo recibido es menor al total.");
      return { metodo: m, recibido: (rec / 100).toFixed(2) };
    }
    case "tarjeta": {
      const numero = v("numero").replace(/[\s-]/g, "");
      if (!/^\d{13,19}$/.test(numero)) throw new Error("Número de tarjeta inválido.");
      if (!/^\d{1,2}\/(\d{2}|\d{4})$/.test(v("vencimiento"))) throw new Error("Vencimiento con formato MM/AA.");
      if (!/^\d{3,4}$/.test(v("cvv"))) throw new Error("CVV inválido.");
      return { metodo: m, numero, vencimiento: v("vencimiento"), cvv: v("cvv") };
    }
    case "transferencia":
      if (v("banco").length < 3) throw new Error("Indica el banco de origen.");
      if (!/^[A-Za-z0-9-]{6,20}$/.test(v("referencia"))) throw new Error("Referencia de 6 a 20 caracteres (letras, números o guiones).");
      return { metodo: m, banco: v("banco"), referencia: v("referencia"), clabe: v("clabe") || null };
    case "paypal":
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v("email"))) throw new Error("Correo de PayPal inválido.");
      return { metodo: m, email: v("email") };
    default:
      throw new Error("Método de pago no soportado.");
  }
}

async function confirmarPago(ev) {
  ev.preventDefault();
  const error = $("#pago-error");
  const btn = $("#confirmar-pago");
  let pago;
  try {
    pago = datosPago();
  } catch (e) {
    error.textContent = e.message;
    return;
  }
  const cliente = $("#cliente").value;
  const cuerpo = {
    cliente_id: cliente ? Number(cliente) : null,
    items: [...state.carrito.values()].map(({ producto, cantidad }) => ({ producto_id: producto.id, cantidad })),
    pago,
  };
  btn.disabled = true;
  btn.textContent = "Procesando…";
  try {
    const venta = await api("/api/ventas", { method: "POST", body: cuerpo });
    // Limpia datos sensibles del formulario inmediatamente.
    $("#form-pago").reset();
    $("#modal-pago").close();
    state.carrito.clear();
    renderCarrito();
    await cargarProductos();
    mostrarTicket(venta);
  } catch (e) {
    error.textContent = e.message;
    const f = $("#form-pago");
    f.cvv.value = "";
  } finally {
    btn.disabled = false;
    btn.textContent = "Confirmar pago";
  }
}

// ---------------------------------------------------------------- ticket
function mostrarTicket(venta) {
  const fila = (a, b, cls) => h("tr", { class: cls }, h("td", {}, a), h("td", {}, b));
  const filas = venta.items.map((i) =>
    fila(`${i.cantidad} × ${i.nombre}`, dineroTxt(i.subtotal)));
  filas.push(fila("Subtotal", dineroTxt(venta.subtotal), "t-sep"));
  filas.push(fila(`IVA (${(Number(state.config.iva) * 100).toFixed(0)}%)`, dineroTxt(venta.iva)));
  filas.push(fila("TOTAL", dineroTxt(venta.total), "t-total"));
  filas.push(fila(`Pago: ${venta.metodo_pago}`, venta.referencia_pago || "", "t-sep"));
  if (venta.recibido !== null) {
    filas.push(fila("Recibido", dineroTxt(venta.recibido)));
    filas.push(fila("Cambio", dineroTxt(venta.cambio)));
  }
  $("#ticket").replaceChildren(
    h("div", { class: "t-head" },
      h("span", { class: "t-ok", "aria-hidden": "true" }, "✓"),
      h("strong", { id: "ticket-titulo" }, state.config.app_name),
      h("div", { class: "t-meta" }, `Folio #${String(venta.id).padStart(6, "0")} · ${venta.fecha}`),
      h("div", { class: "t-meta" }, `Cliente: ${venta.cliente_nombre || "Público en general"}`),
    ),
    h("table", {}, h("tbody", {}, filas)),
    h("div", { class: "t-foot" }, "¡Gracias por su compra!"),
  );
  $("#modal-ticket").showModal();
}

async function verVenta(id) {
  try {
    mostrarTicket(await api(`/api/ventas/${encodeURIComponent(id)}`));
  } catch (e) {
    toast(e.message, "error");
  }
}

// ---------------------------------------------------------------- historial
async function cargarHistorial() {
  const tbody = $("#tabla-ventas");
  try {
    const ventas = await api("/api/ventas?limite=100");
    if (!ventas.length) {
      tbody.replaceChildren(h("tr", {}, h("td", { colspan: 7, class: "empty" }, "Aún no hay ventas registradas.")));
      return;
    }
    tbody.replaceChildren(...ventas.map((v) => h("tr", {},
      h("td", {}, `#${String(v.id).padStart(6, "0")}`),
      h("td", {}, v.fecha),
      h("td", {}, v.cliente_nombre || "Público en general"),
      h("td", { class: "num" }, v.articulos),
      h("td", {}, h("span", { class: "badge" }, v.metodo_pago)),
      h("td", { class: "num" }, dineroTxt(v.total)),
      h("td", { class: "num" }, h("button", { type: "button", class: "btn ghost small", onclick: () => verVenta(v.id) }, "Ver ticket")),
    )));
  } catch (e) {
    toast(e.message, "error");
  }
}

// ---------------------------------------------------------------- inventario
async function cargarInventario() {
  const tbody = $("#tabla-productos");
  try {
    const productos = await api("/api/productos");
    tbody.replaceChildren(...productos.map((p) => h("tr", {},
      h("td", {}, p.nombre),
      h("td", {}, p.categoria || "—"),
      h("td", { class: "num" }, dineroTxt(p.precio)),
      h("td", { class: "num" }, p.stock <= 5 ? h("span", { class: "badge warn" }, p.stock) : p.stock),
      h("td", { class: "num" },
        h("button", { type: "button", class: "btn ghost small", onclick: () => editarProducto(p) }, "Editar"), " ",
        h("button", { type: "button", class: "btn ghost small danger", onclick: () => eliminarProducto(p) }, "Eliminar"),
      ),
    )));
  } catch (e) {
    toast(e.message, "error");
  }
}

function editarProducto(p) {
  const f = $("#form-producto");
  f.producto_id.value = p.id;
  for (const k of ["nombre", "descripcion", "precio", "stock", "categoria", "codigo_barras"]) {
    f[k].value = p[k] ?? "";
  }
  $("#form-producto-titulo").textContent = "Editar producto";
  f.nombre.focus();
}

async function eliminarProducto(p) {
  if (!confirm(`¿Dar de baja «${p.nombre}»? Las ventas anteriores se conservan.`)) return;
  try {
    await api(`/api/productos/${p.id}`, { method: "DELETE" });
    toast("Producto dado de baja.", "ok");
    await Promise.all([cargarInventario(), cargarProductos()]);
  } catch (e) {
    toast(e.message, "error");
  }
}

async function guardarProducto(ev) {
  ev.preventDefault();
  const f = ev.target;
  const err = $(".form-error", f);
  const datos = Object.fromEntries(new FormData(f));
  const id = datos.producto_id;
  delete datos.producto_id;
  if (!datos.nombre.trim()) return void (err.textContent = "El nombre es obligatorio.");
  const precio = aCentavos(datos.precio);
  if (Number.isNaN(precio) || precio < 0) return void (err.textContent = "Precio inválido.");
  if (!/^\d+$/.test(datos.stock)) return void (err.textContent = "Stock inválido.");
  datos.precio = (precio / 100).toFixed(2);
  datos.stock = Number(datos.stock);
  try {
    await api(id ? `/api/productos/${id}` : "/api/productos", { method: id ? "PUT" : "POST", body: datos });
    toast(id ? "Producto actualizado." : "Producto creado.", "ok");
    f.reset();
    await Promise.all([cargarInventario(), cargarProductos()]);
  } catch (e) {
    err.textContent = e.message;
  }
}

// ---------------------------------------------------------------- resumen
async function cargarResumen() {
  try {
    const r = await api("/api/resumen");
    $("#k-ventas").textContent = r.ventas;
    $("#k-total").textContent = dineroTxt(r.total);
    $("#k-promedio").textContent = dineroTxt(r.ticket_promedio);
    $("#k-rechazos").textContent = r.pagos_rechazados;
    const max = Math.max(1, ...r.por_metodo.map((m) => aCentavos(m.total)));
    $("#por-metodo").replaceChildren(...(r.por_metodo.length ? r.por_metodo.map((m) => {
      const barra = h("i");
      barra.style.width = `${(aCentavos(m.total) / max) * 100}%`;
      return h("li", {},
        h("div", { class: "bar-label" }, h("span", {}, `${m.metodo} (${m.ventas})`), h("strong", {}, dineroTxt(m.total))),
        h("div", { class: "bar" }, barra));
    }) : [h("li", { class: "empty" }, "Sin ventas hoy.")]));
    $("#bajo-stock").replaceChildren(...(r.bajo_stock.length
      ? r.bajo_stock.map((p) => h("li", {}, h("span", {}, p.nombre), h("span", { class: "badge warn" }, `${p.stock} disp.`)))
      : [h("li", { class: "empty" }, "Inventario en buen nivel.")]));
  } catch (e) {
    toast(e.message, "error");
  }
}

// ---------------------------------------------------------------- arranque
function reloj() {
  $("#clock").textContent = new Date().toLocaleString("es-MX", {
    weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
  });
}

async function init() {
  try {
    state.config = await api("/api/config");
  } catch { /* se usan valores por defecto */ }
  document.title = state.config.app_name;
  $("#app-name").textContent = state.config.app_name;
  $("#t-iva-label").textContent = `IVA (${(Number(state.config.iva) * 100).toFixed(0)}%)`;

  for (const b of $$("[data-close]")) b.addEventListener("click", () => b.closest("dialog").close());
  for (const tab of $$(".tab")) tab.addEventListener("click", () => mostrarVista(tab.dataset.view));
  $("#buscar").addEventListener("input", renderProductos);
  $("#buscar").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const lista = productosFiltrados();
    if (lista.length === 1 && lista[0].stock > 0) {
      agregar(lista[0]);
      e.target.value = "";
      renderProductos();
    }
  });
  $("#vaciar").addEventListener("click", () => { state.carrito.clear(); renderCarrito(); renderProductos(); });
  $("#cobrar").addEventListener("click", abrirCobro);
  $("#mb-cobrar").addEventListener("click", abrirCobro);
  $("#ver-carrito").addEventListener("click", () => $(".cart").scrollIntoView({ behavior: "smooth" }));
  $("#nuevo-cliente").addEventListener("click", abrirModalCliente);
  $("#form-cliente").addEventListener("submit", guardarCliente);
  $("#form-pago").addEventListener("submit", confirmarPago);
  $("#form-pago").addEventListener("change", (e) => { if (e.target.name === "metodo") actualizarCampos(); });
  $("#form-pago").recibido.addEventListener("input", actualizarCambio);
  $("#modal-pago").addEventListener("close", () => { const f = $("#form-pago"); f.numero.value = ""; f.cvv.value = ""; });
  $("#imprimir").addEventListener("click", () => window.print());
  $("#cerrar-ticket").addEventListener("click", () => { $("#modal-ticket").close(); $("#buscar").focus(); });
  $("#form-producto").addEventListener("submit", guardarProducto);
  $("#form-producto").addEventListener("reset", () => {
    $("#form-producto").producto_id.value = "";
    $("#form-producto-titulo").textContent = "Nuevo producto";
    $(".form-error", $("#form-producto")).textContent = "";
  });
  $("#refrescar-historial").addEventListener("click", cargarHistorial);
  document.addEventListener("keydown", (e) => {
    if (e.key === "F2" && !$("#modal-pago").open) { e.preventDefault(); abrirCobro(); }
  });

  reloj();
  setInterval(reloj, 30_000);
  renderCarrito();
  await Promise.all([cargarProductos(), cargarClientes()]);
  $("#buscar").focus();
}

document.addEventListener("DOMContentLoaded", init);
