// Caja del restaurante: menú, orden, cobro y tickets.
import {
  $,
  api,
  contar,
  coloresCategoria,
  currentUser,
  el,
  estadoBadge,
  formatDateTime,
  formatTime,
  iconoCategoria,
  iconoProducto,
  money,
  reanimar,
  retryButton,
  saludo,
  setLoading,
  setUnauthorizedHandler,
  showToast,
  sinMovimiento,
  stateBox,
  ticketLines,
  TIME_ZONE,
  whatsappUrl,
} from "./common.js";

const CLAVE_CARRITO = "rest_carrito_v2";
const ORIGEN_ICONO = { Mostrador: "🏪", Teléfono: "📞", DoorDash: "🛵", "Uber Eats": "🚗" };
const PAGO_ICONO = { Efectivo: "💵", Tarjeta: "💳", Transferencia: "🏦", Plataforma: "📱" };

let taxRate = 0.16;
let storeName = "Hamburguesas y Alitas";
let menuProducts = [];
let selectedCategory = "Todos";
let selectedProduct = null;
let usuario = null;
let relojTimer = null;
let hoyTimer = null;
let clienteTimer = null;
const cart = [];

// ---------- Sesión ---------------------------------------------------------

function mostrar(panel) {
  $("#bootPanel").hidden = true;
  $("#loginPanel").hidden = panel !== "login";
  $("#posPanel").hidden = panel !== "pos";
  $("#logoutButton").hidden = panel !== "pos";
  $("#sessionStatus").hidden = panel !== "pos";
  document.body.classList.toggle("has-cart-bar", panel === "pos");
}

async function entrar(nombre) {
  usuario = nombre;
  $("#sessionStatus").textContent = nombre;
  mostrar("pos");
  iniciarReloj();
  await Promise.all([loadMenu(), loadRecentOrders(), loadHoy()]);
  clearInterval(hoyTimer);
  hoyTimer = setInterval(() => {
    if (!document.hidden) loadHoy();
  }, 120_000);
}

function salir() {
  usuario = null;
  clearInterval(hoyTimer);
  clearInterval(relojTimer);
  mostrar("login");
  $("#username").focus();
}

setUnauthorizedHandler(() => {
  if (usuario) showToast("Tu sesión terminó. Vuelve a iniciar sesión.", true);
  salir();
});

function iniciarReloj() {
  const [icono, texto] = saludo();
  $("#saludoIcono").textContent = icono;
  $("#saludoTexto").textContent = `${texto}, ${usuario}`;
  const pintar = () => {
    $("#reloj").textContent = new Intl.DateTimeFormat("es-MX", {
      timeZone: TIME_ZONE, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).format(new Date());
  };
  pintar();
  clearInterval(relojTimer);
  relojTimer = setInterval(pintar, 1000);
}

// ---------- Resumen de hoy -------------------------------------------------

async function loadHoy() {
  try {
    const data = await api("/api/reportes");
    const total = Number(data.total_hoy?.total || 0);
    const pedidos = Number(data.total_hoy?.pedidos || 0);
    contar($("#hoyTotal"), total);
    contar($("#hoyPedidos"), pedidos, (n) => String(Math.round(n)));
    contar($("#hoyPromedio"), pedidos ? total / pedidos : 0);
    const ayer = Number(data.total_ayer?.a_esta_hora || 0);
    const vs = $("#hoyVsAyer");
    if (ayer > 0) {
      const pct = Math.round(((total - ayer) / ayer) * 100);
      vs.textContent = `${pct >= 0 ? "▲" : "▼"} ${Math.abs(pct)}% vs. ayer a esta hora`;
      vs.className = pct >= 0 ? "sube" : "baja";
    } else {
      vs.textContent = total > 0 ? "Ayer a esta hora: $0" : "";
      vs.className = "faint";
    }
  } catch {
    // El resumen es informativo; si falla no se interrumpe la caja.
  }
}

// ---------- Menú -------------------------------------------------------------

async function loadMenu() {
  const grid = $("#menu");
  grid.replaceChildren(...Array.from({ length: 8 }, () => el("div", { class: "skeleton skeleton-card" })));
  $("#menuState").replaceChildren();
  try {
    const data = await api("/api/menu");
    menuProducts = data.productos;
    taxRate = data.configuracion.iva;
    storeName = data.configuracion.nombre_tienda;
    $("#storeName").textContent = storeName;
    document.title = `Caja · ${storeName}`;
    $("#taxLabel").textContent = `IVA (${(taxRate * 100).toLocaleString("es-MX")} %)`;
    restaurarCarrito();
    renderCategories();
    renderMenu();
    renderCart();
  } catch (error) {
    grid.replaceChildren();
    $("#menuState").replaceChildren(stateBox({ title: "No se pudo cargar el menú", message: error.message, error: true, action: retryButton(loadMenu) }));
  }
}

function renderCategories() {
  const conteo = new Map();
  for (const p of menuProducts) conteo.set(p.categoria, (conteo.get(p.categoria) || 0) + 1);
  const categorias = ["Todos", ...conteo.keys()];
  $("#categories").replaceChildren(...categorias.map((cat) =>
    el("button", {
      type: "button",
      class: "chip",
      "aria-pressed": String(cat === selectedCategory),
      onClick: () => {
        selectedCategory = cat;
        renderCategories();
        renderMenu();
      },
    }, el("span", { class: "chip-ico", "aria-hidden": "true", text: cat === "Todos" ? "🍽️" : iconoCategoria(cat) }), cat,
    el("span", { class: "chip-count", text: String(cat === "Todos" ? menuProducts.length : conteo.get(cat)) }))));
}

function enCarrito(id) {
  return cart.filter((i) => i.id === id).reduce((t, i) => t + i.quantity, 0);
}

function filtrados() {
  const query = $("#search").value.trim().toLocaleLowerCase("es-MX");
  return menuProducts.filter((p) =>
    (selectedCategory === "Todos" || p.categoria === selectedCategory) &&
    (`${p.nombre} ${p.categoria}`).toLocaleLowerCase("es-MX").includes(query));
}

function renderMenu() {
  const products = filtrados();
  const grid = $("#menu");
  $("#menuState").replaceChildren(products.length ? "" : stateBox({ title: "Sin resultados", message: "Prueba con otra búsqueda o categoría." }));
  grid.replaceChildren(...products.map((product, i) => {
    const [c1, c2] = coloresCategoria(product.categoria);
    const n = enCarrito(product.id);
    return el("button", {
      type: "button",
      class: "menu-card",
      style: `--c1:${c1};--c2:${c2};--i:${Math.min(i, 16)}`,
      "data-id": product.id,
      "aria-label": `${product.nombre}, ${money.format(product.precio)}`,
      onClick: (ev) => chooseProduct(product, ev.currentTarget),
    },
    el("span", { class: "menu-card-ico", "aria-hidden": "true", text: iconoProducto(product.nombre, product.categoria) }),
    n ? el("span", { class: "menu-card-badge", text: String(n) }) : null,
    el("span", { class: "menu-card-cat", text: product.categoria }),
    el("span", { class: "menu-card-name", text: product.nombre }),
    el("span", { class: "menu-card-foot" },
      el("span", { class: "menu-card-price num", text: money.format(product.precio) }),
      product.modificadores.length ? el("span", { class: "menu-card-mods", text: `${product.modificadores.length} ${product.modificadores.length === 1 ? "opción" : "opciones"}` }) : el("span", { class: "menu-card-mas", "aria-hidden": "true", text: "+" })));
  }));
}

function chooseProduct(product, origen) {
  if (!product.modificadores.length) {
    addToCart(product, [], origen);
    return;
  }
  selectedProduct = { product, origen };
  $("#modifierTitle").textContent = `${iconoProducto(product.nombre, product.categoria)} ${product.nombre}`;
  $("#modifierPrice").textContent = money.format(product.precio);
  $("#modifierOptions").replaceChildren(...product.modificadores.map((mod) =>
    el("label", { class: "option" }, el("input", { type: "checkbox", name: "modifier", value: mod }), el("span", { text: mod }))));
  $("#modifierDialog").showModal();
}

function addToCart(product, modifiers, origen) {
  const mods = [...modifiers].sort();
  const existing = cart.find((i) => i.id === product.id && i.modifiers.join("|") === mods.join("|"));
  if (existing) existing.quantity = Math.min(existing.quantity + 1, 50);
  else cart.push({ id: product.id, name: product.nombre, categoria: product.categoria, price: product.precio, quantity: 1, modifiers: mods });
  volar(product, origen);
  renderCart();
  renderMenuBadges();
}

/** Lanza el ícono del producto hacia la orden. */
function volar(product, origen) {
  const destino = window.innerWidth >= 1024 ? $("#cartTitle") : $("#mobileCartBar");
  if (!origen || !destino || sinMovimiento() || destino.hidden) return;
  const a = origen.getBoundingClientRect();
  const b = destino.getBoundingClientRect();
  const nodo = el("span", { class: "vuela", "aria-hidden": "true", text: iconoProducto(product.nombre, product.categoria) });
  nodo.style.left = `${a.left + a.width / 2 - 20}px`;
  nodo.style.top = `${a.top + a.height / 2 - 20}px`;
  document.body.append(nodo);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + a.height / 2);
  nodo.animate([
    { transform: "translate(0,0) scale(1)", opacity: 1 },
    { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 90}px) scale(1.25)`, opacity: 1, offset: 0.45 },
    { transform: `translate(${dx}px, ${dy}px) scale(.4)`, opacity: 0.2 },
  ], { duration: 650, easing: "cubic-bezier(.5,0,.4,1)" }).finished.then(() => {
    nodo.remove();
    reanimar($("#cartCount"), "rebota");
    reanimar($("#mobileCartBar"), "rebota");
  });
}

function renderMenuBadges() {
  for (const card of document.querySelectorAll(".menu-card[data-id]")) {
    const n = enCarrito(Number(card.dataset.id));
    let badge = card.querySelector(".menu-card-badge");
    if (!n) {
      badge?.remove();
      continue;
    }
    if (!badge) {
      badge = el("span", { class: "menu-card-badge" });
      card.append(badge);
    }
    if (badge.textContent !== String(n)) {
      badge.textContent = String(n);
      reanimar(badge, "rebota");
    }
  }
}

// ---------- Orden ------------------------------------------------------------

function totales() {
  const subtotal = cart.reduce((t, i) => t + Math.round(i.price * 100) * i.quantity, 0);
  const tax = Math.round(subtotal * taxRate);
  return { subtotal: subtotal / 100, tax: tax / 100, total: (subtotal + tax) / 100, piezas: cart.reduce((t, i) => t + i.quantity, 0) };
}

function guardarCarrito() {
  try {
    localStorage.setItem(CLAVE_CARRITO, JSON.stringify(cart.map(({ id, quantity, modifiers }) => ({ id, quantity, modifiers }))));
  } catch {
    // Sin almacenamiento disponible: la orden solo vive en esta pestaña.
  }
}

function restaurarCarrito() {
  if (cart.length) return;
  let guardado = [];
  try {
    guardado = JSON.parse(localStorage.getItem(CLAVE_CARRITO) || "[]");
  } catch {
    guardado = [];
  }
  for (const g of Array.isArray(guardado) ? guardado : []) {
    const p = menuProducts.find((x) => x.id === g.id);
    if (!p || !Number.isSafeInteger(g.quantity) || g.quantity < 1) continue;
    const mods = (Array.isArray(g.modifiers) ? g.modifiers : []).filter((m) => p.modificadores.includes(m));
    cart.push({ id: p.id, name: p.nombre, categoria: p.categoria, price: p.precio, quantity: Math.min(g.quantity, 50), modifiers: mods });
  }
  if (cart.length) showToast("Recuperamos la orden que tenías abierta.");
}

function renderCart() {
  const { subtotal, tax, total, piezas } = totales();
  $("#cart").replaceChildren(...cart.map((item) =>
    el("li", { class: "cart-line" },
      el("div", {},
        el("p", { class: "cart-line-name" }, el("span", { class: "cart-ico", "aria-hidden": "true", text: iconoProducto(item.name, item.categoria) }), item.name),
        item.modifiers.length ? el("p", { class: "cart-line-mods", text: item.modifiers.join(" · ") }) : null,
        el("p", { class: "cart-line-price num", text: `${money.format(item.price)} c/u` }),
        el("div", { class: "qty" },
          el("button", { type: "button", class: "btn btn-sm btn-icon", "aria-label": `Quitar una unidad de ${item.name}`, text: item.quantity === 1 ? "🗑" : "−", onClick: () => updateQuantity(item, -1) }),
          el("span", { class: "qty-value num", text: String(item.quantity) }),
          el("button", { type: "button", class: "btn btn-sm btn-icon", "aria-label": `Agregar una unidad de ${item.name}`, text: "+", disabled: item.quantity >= 50, onClick: () => updateQuantity(item, 1) }))),
      el("span", { class: "cart-line-total num", text: money.format(item.price * item.quantity) }))));

  $("#emptyCart").hidden = cart.length > 0;
  $("#clearCart").disabled = cart.length === 0;
  $("#checkoutButton").disabled = cart.length === 0;
  $("#checkoutButton").textContent = cart.length ? `Cobrar ${money.format(total)}` : "Cobrar";
  $("#cartCount").textContent = String(piezas);
  $("#subtotal").textContent = money.format(subtotal);
  $("#tax").textContent = money.format(tax);
  contar($("#total"), total, (n) => money.format(n), 450);
  $("#mobileCartBar").hidden = cart.length === 0;
  $("#mobileCartCount").textContent = `${piezas} ${piezas === 1 ? "producto" : "productos"}`;
  $("#mobileCartTotal").textContent = money.format(total);
  guardarCarrito();
  pintarEfectivo();
}

function updateQuantity(item, amount) {
  item.quantity += amount;
  if (item.quantity < 1) cart.splice(cart.indexOf(item), 1);
  renderCart();
  renderMenuBadges();
}

// ---------- Efectivo y cambio ---------------------------------------------

function sugerencias(total) {
  const opciones = new Set();
  for (const paso of [10, 20, 50, 100, 200, 500, 1000]) {
    const v = Math.ceil(total / paso) * paso;
    if (v > total + 0.001) opciones.add(v);
  }
  return [...opciones].sort((a, b) => a - b).slice(0, 4);
}

function pintarEfectivo() {
  const esEfectivo = $("#paymentMethod").value === "Efectivo";
  const { total } = totales();
  $("#cashBox").hidden = !esEfectivo || cart.length === 0;
  if ($("#cashBox").hidden) return;
  const quick = $("#cashQuick");
  const montos = [total, ...sugerencias(total)];
  quick.replaceChildren(...montos.map((m, i) =>
    el("button", { type: "button", class: "chip", text: i === 0 ? "Exacto" : money.format(m), onClick: () => {
      $("#cashReceived").value = m.toFixed(2);
      pintarCambio();
    } })));
  pintarCambio();
}

function cambioActual() {
  const recibido = Number($("#cashReceived").value);
  const { total } = totales();
  if (!(recibido > 0)) return null;
  return { recibido, cambio: Math.round((recibido - total) * 100) / 100 };
}

function pintarCambio() {
  const out = $("#cashChange");
  const c = cambioActual();
  if (!c) {
    out.hidden = true;
    return;
  }
  out.hidden = false;
  out.classList.toggle("falta", c.cambio < 0);
  out.replaceChildren(c.cambio < 0
    ? el("span", { text: `Faltan ${money.format(-c.cambio)}` })
    : el("span", {}, "Cambio ", el("b", { class: "num", text: money.format(c.cambio) })));
  reanimar(out, "rebota");
}

// ---------- Cliente ----------------------------------------------------------

async function buscarCliente() {
  const hint = $("#clienteHint");
  const digitos = $("#customerPhone").value.replace(/\D/gu, "");
  if (digitos.length < 7) {
    hint.hidden = true;
    return;
  }
  try {
    const { clientes } = await api(`/api/clientes?q=${encodeURIComponent(digitos)}&limite=5`);
    const cliente = clientes.find((c) => c.telefono.replace(/\D/gu, "").endsWith(digitos.slice(-10)));
    hint.hidden = false;
    if (!cliente) {
      hint.className = "cliente-hint nuevo";
      hint.textContent = "🆕 Cliente nuevo: se guardará con esta orden.";
      return;
    }
    hint.className = `cliente-hint ${cliente.pedidos_total >= 5 ? "vip" : "conocido"}`;
    hint.replaceChildren(
      el("b", { text: `${cliente.pedidos_total >= 5 ? "⭐ Cliente frecuente" : "👋 Ya nos visitó"}: ${cliente.nombre}` }),
      el("span", { text: ` · ${cliente.pedidos_total} ${cliente.pedidos_total === 1 ? "pedido" : "pedidos"} · ${money.format(cliente.gastado_total)} en total · última vez ${formatDateTime(cliente.ultima_compra, { timeStyle: undefined })}` }));
    if (!$("#customerName").value.trim()) $("#customerName").value = cliente.nombre;
    if (!$("#customerEmail").value.trim() && cliente.correo) $("#customerEmail").value = cliente.correo;
    if (!$("#customerAddress").value.trim() && cliente.direccion) $("#customerAddress").value = cliente.direccion;
  } catch {
    hint.hidden = true;
  }
}

// ---------- Tickets y órdenes ---------------------------------------------

function buildTicket(order, { nueva = false, efectivo = null } = {}) {
  const lines = ticketLines(order, storeName);
  if (efectivo && efectivo.cambio >= 0) {
    const i = lines.findIndex((l) => l.startsWith("Pago:"));
    lines.splice(i + 1, 0, `Recibido: ${money.format(efectivo.recibido)}`, `Cambio: ${money.format(efectivo.cambio)}`);
  }
  const texto = lines.join("\n");
  $("#ticketText").textContent = texto;
  $("#whatsappLink").href = whatsappUrl(texto, order.cliente_telefono);
  $("#ticketOk").hidden = !nueva;
  if (nueva) {
    $("#ticketCodigo").textContent = `#${order.codigo_recogida}`;
    $("#ticketCambio").hidden = !(efectivo && efectivo.cambio > 0);
    if (efectivo && efectivo.cambio > 0) $("#ticketCambio").textContent = `Entrega de cambio: ${money.format(efectivo.cambio)}`;
    reanimar($("#ticketOk"), "entra");
    confeti();
  }
  $("#ticketDialog").showModal();
  $("#ticketDialog").scrollTop = 0;
  if (nueva) $("#ticketOk").focus({ preventScroll: true });
}

function confeti() {
  if (sinMovimiento()) return;
  const colores = ["#f97316", "#facc15", "#22c55e", "#38bdf8", "#ec4899", "#a855f7"];
  const capa = el("div", { class: "confeti", "aria-hidden": "true" });
  for (let i = 0; i < 70; i += 1) {
    capa.append(el("i", { style: `--x:${Math.random() * 100}vw;--dx:${(Math.random() - 0.5) * 220}px;--d:${(Math.random() * 0.4).toFixed(2)}s;--t:${(1.6 + Math.random() * 1.2).toFixed(2)}s;--r:${Math.round(Math.random() * 720)}deg;background:${colores[i % colores.length]}` }));
  }
  document.body.append(capa);
  setTimeout(() => capa.remove(), 3400);
}

async function abrirTicket(id) {
  try {
    const data = await api(`/api/orders/${encodeURIComponent(id)}`);
    buildTicket(data.orden);
  } catch (error) {
    showToast(error.message, true);
  }
}

async function loadRecentOrders() {
  const cont = $("#recentOrders");
  if (!cont.firstChild) cont.replaceChildren(stateBox({ loading: true, message: "Cargando órdenes…" }));
  try {
    const { ordenes } = await api("/api/orders?limite=15");
    if (!ordenes.length) {
      cont.replaceChildren(stateBox({ title: "Todavía no hay órdenes", message: "La primera que cobres aparecerá aquí." }));
      return;
    }
    const filas = ordenes.map((o, i) =>
      el("tr", { class: `fila-entra${o.estado === "cancelado" ? " cancelada" : ""}`, style: `--i:${i}` },
        el("td", { class: "nowrap num" }, formatTime(o.fecha)),
        el("td", { class: "nowrap" }, el("span", { class: "codigo", text: `#${o.codigo_recogida}` })),
        el("td", {}, el("span", { class: "strong", text: o.cliente_nombre }), el("span", { class: "cell-sub num", text: o.cliente_telefono })),
        el("td", { class: "nowrap hide-sm" }, `${ORIGEN_ICONO[o.origen] || ""} ${o.origen}`),
        el("td", { class: "nowrap hide-sm" }, `${PAGO_ICONO[o.metodo_pago] || ""} ${o.metodo_pago}`),
        el("td", { class: "nowrap right strong num" }, money.format(o.total)),
        el("td", { class: "nowrap" }, estadoBadge(o.estado)),
        el("td", { class: "right" }, el("button", { type: "button", class: "btn btn-sm", text: "Ticket", onClick: () => abrirTicket(o.id) }))));
    cont.replaceChildren(el("div", { class: "table-wrap" },
      el("table", { class: "data-table" },
        el("thead", {}, el("tr", {}, ["Hora", "Código", "Cliente", "Origen", "Pago", "Total", "Estado", ""].map((t, i) =>
          el("th", { class: [3, 4].includes(i) ? "hide-sm" : i === 5 ? "right" : undefined, text: t })))),
        el("tbody", {}, filas))));
  } catch (error) {
    cont.replaceChildren(stateBox({ title: "No se pudieron cargar las órdenes", message: error.message, error: true, action: retryButton(loadRecentOrders) }));
  }
}

// ---------- Eventos ----------------------------------------------------------

$("#loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("#loginButton");
  const error = $("#loginError");
  error.hidden = true;
  setLoading(button, true);
  try {
    const result = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ username: $("#username").value, password: $("#password").value }),
    });
    $("#password").value = "";
    await entrar(result.usuario);
    showToast(`¡Bienvenido, ${result.usuario}!`);
  } catch (err) {
    error.textContent = err.message;
    error.hidden = false;
    reanimar($(".login-card"), "sacude");
  } finally {
    setLoading(button, false);
  }
});

$("#logoutButton").addEventListener("click", async () => {
  try {
    await api("/api/login", { method: "DELETE" });
  } finally {
    salir();
  }
});

$("#search").addEventListener("input", renderMenu);
$("#search").addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    ev.currentTarget.value = "";
    renderMenu();
  }
  if (ev.key === "Enter") {
    const lista = filtrados();
    if (lista.length === 1) chooseProduct(lista[0], document.querySelector(".menu-card[data-id]"));
  }
});
document.addEventListener("keydown", (ev) => {
  if (ev.key === "/" && !["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName) && !$("#posPanel").hidden && !document.querySelector("dialog[open]")) {
    ev.preventDefault();
    $("#search").focus();
  }
});

$("#modifierForm").addEventListener("submit", (event) => {
  if (event.submitter?.id !== "addWithModifiers") return;
  event.preventDefault();
  if (selectedProduct) {
    const mods = [...$("#modifierOptions").querySelectorAll("input:checked")].map((i) => i.value);
    addToCart(selectedProduct.product, mods, selectedProduct.origen);
  }
  $("#modifierDialog").close();
});

$("#clearCart").addEventListener("click", () => {
  if (!cart.length || !window.confirm("¿Vaciar la orden actual?")) return;
  cart.splice(0, cart.length);
  renderCart();
  renderMenuBadges();
});

$("#mobileCartBar").addEventListener("click", () => $("#cartPanel").scrollIntoView({ behavior: sinMovimiento() ? "auto" : "smooth", block: "start" }));
$("#paymentMethod").addEventListener("change", pintarEfectivo);
$("#cashReceived").addEventListener("input", pintarCambio);
$("#customerPhone").addEventListener("input", () => {
  clearTimeout(clienteTimer);
  clienteTimer = setTimeout(buscarCliente, 450);
});

$("#orderForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (cart.length === 0) return;
  const error = $("#orderError");
  error.hidden = true;
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const efectivo = $("#paymentMethod").value === "Efectivo" ? cambioActual() : null;
  if (efectivo && efectivo.cambio < 0) {
    error.textContent = `El efectivo recibido no alcanza: faltan ${money.format(-efectivo.cambio)}.`;
    error.hidden = false;
    return;
  }
  const button = $("#checkoutButton");
  setLoading(button, true);
  try {
    const data = await api("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        cliente_nombre: $("#customerName").value,
        cliente_telefono: $("#customerPhone").value,
        cliente_correo: $("#customerEmail").value,
        cliente_direccion: $("#customerAddress").value,
        origen: $("#origin").value,
        metodo_pago: $("#paymentMethod").value,
        productos: cart.map((item) => ({ producto_id: item.id, cantidad: item.quantity, modificadores: item.modifiers })),
      }),
    });
    cart.splice(0, cart.length);
    for (const id of ["#customerName", "#customerPhone", "#customerEmail", "#customerAddress", "#cashReceived"]) $(id).value = "";
    $("#clienteHint").hidden = true;
    renderCart();
    renderMenuBadges();
    buildTicket(data.orden, { nueva: true, efectivo });
    loadRecentOrders();
    loadHoy();
  } catch (err) {
    error.textContent = err.message;
    error.hidden = false;
    showToast(err.message, true);
  } finally {
    setLoading(button, false);
    button.disabled = cart.length === 0;
  }
});

$("#refreshOrders").addEventListener("click", () => {
  loadRecentOrders();
  loadHoy();
});
$("#printTicket").addEventListener("click", () => window.print());
$("#closeTicket").addEventListener("click", () => $("#ticketDialog").close());
$("#ticketDialog").addEventListener("close", () => {
  if (!$("#posPanel").hidden) $("#search").focus({ preventScroll: true });
});

// ---------- Arranque ---------------------------------------------------------

(async () => {
  const actual = await currentUser();
  if (actual) await entrar(actual);
  else salir();
})();
