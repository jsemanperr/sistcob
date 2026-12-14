// Utilidades compartidas por la caja (app.js) y el panel (admin.js).

export const money = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
export const TIME_ZONE = "America/Mexico_City";
export const $ = (selector, root = document) => root.querySelector(selector);

/** Crea un elemento con propiedades y textos de forma segura (sin innerHTML). */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key in node && typeof value !== "string") node[key] = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

let toastTimer;
export function showToast(message, isError = false) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.toggle("error", isError);
  toast.setAttribute("role", isError ? "alert" : "status");
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), isError ? 5000 : 3200);
}

let onUnauthorized = () => {};
export function setUnauthorizedHandler(handler) {
  onUnauthorized = handler;
}

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      credentials: "same-origin",
      ...options,
      headers: {
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...options.headers,
      },
    });
  } catch {
    throw new ApiError("Sin conexión con el servidor. Revisa tu red e inténtalo de nuevo.", 0);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && path !== "/api/login") onUnauthorized();
    throw new ApiError(data.error || `La solicitud no pudo completarse (${response.status}).`, response.status);
  }
  return data;
}

/** Devuelve el usuario si ya hay sesión (cookie) o null. */
export async function currentUser() {
  try {
    const response = await fetch("/api/login", { credentials: "same-origin" });
    if (!response.ok) return null;
    const data = await response.json();
    return data.usuario || null;
  } catch {
    return null;
  }
}

export function setLoading(button, loading) {
  if (!button) return;
  button.disabled = loading;
  button.classList.toggle("is-loading", loading);
  button.setAttribute("aria-busy", String(loading));
}

export function formatDateTime(value, options = {}) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
    ...options,
  }).format(date);
}

export function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

const ESTADOS = {
  completado: ["Completado", "badge-success"],
  pendiente: ["Pendiente", "badge-warning"],
  cancelado: ["Cancelado", "badge-danger"],
};

export function estadoBadge(estado) {
  const [label, clase] = ESTADOS[estado] || [estado || "—", ""];
  return el("span", { class: `badge ${clase}`, text: label });
}

/** Estado vacío / error / carga reutilizable para tablas y listas. */
export function stateBox({ title, message, error = false, loading = false, action = null }) {
  return el(
    "div",
    { class: `state${error ? " state-error" : ""}`, role: error ? "alert" : "status" },
    loading ? el("span", { class: "spinner", "aria-hidden": "true" }) : null,
    title ? el("p", { class: "state-title", text: title }) : null,
    message ? el("p", { text: message }) : null,
    action,
  );
}

export function retryButton(handler) {
  return el("button", { type: "button", class: "btn btn-sm", text: "Reintentar", onClick: handler });
}

/** Construye el texto del ticket térmico (80 mm, ~40 columnas). */
export function ticketLines(order, storeName = "Hamburguesas y Alitas") {
  const rule = "-".repeat(40);
  const pad = (left, right) => {
    const space = Math.max(1, 40 - left.length - right.length);
    return `${left}${" ".repeat(space)}${right}`;
  };
  const lines = [
    storeName.toUpperCase(),
    rule,
    `Orden: #${order.codigo_recogida}`,
    `${order.tipo_servicio || "Para llevar"}${order.mesa ? ` · Mesa ${order.mesa}` : ""} · ${order.origen}`,
    `Fecha: ${formatDateTime(order.fecha, { timeStyle: "medium" })}`,
  ];
  if (order.estado === "cancelado") lines.push("*** ORDEN CANCELADA ***");
  lines.push(rule, "PRODUCTOS", rule);

  for (const item of order.productos) {
    lines.push(pad(`${item.cantidad} x ${item.nombre}`, money.format(item.subtotal)));
    for (const modifier of item.modificadores || []) lines.push(`    - ${modifier}`);
  }

  lines.push(
    rule,
    pad("Subtotal:", money.format(order.subtotal)),
    ...(Number(order.descuento) > 0 ? [pad(`Descuento${order.motivo_descuento ? ` (${order.motivo_descuento})` : ""}:`.slice(0, 30), `-${money.format(order.descuento)}`)] : []),
    pad("IVA:", money.format(order.impuesto)),
    ...(Number(order.propina) > 0 ? [pad("Propina:", money.format(order.propina))] : []),
    pad("TOTAL:", money.format(order.total)),
    `Pago: ${order.metodo_pago}`,
    rule,
    "CLIENTE",
    `Nombre: ${order.cliente_nombre}`,
  );
  if (order.cliente_telefono) lines.push(`Teléfono: ${order.cliente_telefono}`);
  if (order.cliente_correo) lines.push(`Correo: ${order.cliente_correo}`);
  if (order.cliente_direccion) lines.push(`Dirección: ${order.cliente_direccion}`);
  if (order.notas) lines.push(rule, "NOTAS", order.notas);
  lines.push(rule, "¡Gracias por tu compra!", `Folio: ${order.id}`);
  return lines;
}

/** Enlace de WhatsApp: si hay teléfono, abre el chat de ese cliente. */
export function whatsappUrl(text, phone = "") {
  let digits = String(phone).replace(/\D/gu, "");
  if (digits.length === 10) digits = `52${digits}`; // celular MX sin lada de país
  const base = digits.length >= 11 ? `https://wa.me/${digits}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(text)}`;
}

// ---------- Íconos y colores del menú ------------------------------------

const ICONOS = [
  [/boneless|alita|wing|tender|pollo|chicken/iu, "🍗"],
  [/wrap/iu, "🌯"],
  [/hamburg|burger|sammy|doble carne|cheese(?!cake)/iu, "🍔"],
  [/aros|cebolla/iu, "🧅"],
  [/papa|fries/iu, "🍟"],
  [/limon/iu, "🍋"],
  [/agua/iu, "💧"],
  [/t[eé] helado/iu, "🧋"],
  [/malteada.*choco/iu, "🍫"],
  [/malteada/iu, "🥤"],
  [/refresco|soda/iu, "🥤"],
  [/coleslaw|ensalada|c[eé]sar/iu, "🥗"],
  [/brownie/iu, "🍫"],
  [/cheesecake/iu, "🍰"],
  [/pay|pie/iu, "🥧"],
];

const CATEGORIAS = {
  hamburguesas: ["🍔", "#f97316", "#facc15"],
  alitas: ["🍗", "#ef4444", "#f97316"],
  pollo: ["🍗", "#f59e0b", "#fde047"],
  papas: ["🍟", "#eab308", "#f97316"],
  bebidas: ["🥤", "#38bdf8", "#6366f1"],
  ensaladas: ["🥗", "#22c55e", "#a3e635"],
  postres: ["🍰", "#ec4899", "#a855f7"],
};

const normaliza = (texto) => String(texto || "").toLocaleLowerCase("es-MX").normalize("NFD").replace(/[̀-ͯ]/gu, "");

/** Ícono (emoji) de un producto según su nombre o su categoría. */
export function iconoProducto(nombre, categoria = "") {
  for (const [patron, icono] of ICONOS) if (patron.test(nombre)) return icono;
  return iconoCategoria(categoria);
}

export function iconoCategoria(categoria) {
  return (CATEGORIAS[normaliza(categoria)] || ["🍽️"])[0];
}

/** Par de colores para el degradado de una categoría. */
export function coloresCategoria(categoria) {
  const fila = CATEGORIAS[normaliza(categoria)];
  if (fila) return [fila[1], fila[2]];
  let h = 0;
  for (const c of normaliza(categoria)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return [`hsl(${h} 80% 55%)`, `hsl(${(h + 40) % 360} 85% 60%)`];
}

// ---------- Animaciones ---------------------------------------------------

export const sinMovimiento = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const ultimos = new Map();

/**
 * Anima un número desde su valor anterior (o 0) hasta `valor`.
 * `formato` recibe el número y devuelve el texto.
 */
export function contar(nodo, valor, formato = (n) => money.format(n), duracion = 900) {
  if (!nodo) return;
  const clave = nodo.id || nodo.dataset.clave;
  const desde = clave && ultimos.has(clave) ? ultimos.get(clave) : 0;
  if (clave) ultimos.set(clave, valor);
  if (sinMovimiento() || desde === valor) {
    nodo.textContent = formato(valor);
    return;
  }
  const inicio = performance.now();
  const paso = (ahora) => {
    const t = Math.min(1, (ahora - inicio) / duracion);
    const e = 1 - (1 - t) ** 3;
    nodo.textContent = formato(desde + (valor - desde) * e);
    if (t < 1) requestAnimationFrame(paso);
    else nodo.textContent = formato(valor);
  };
  requestAnimationFrame(paso);
}

/** Reinicia una animación CSS de un nodo (por ejemplo un "rebote"). */
export function reanimar(nodo, clase) {
  if (!nodo) return;
  nodo.classList.remove(clase);
  void nodo.offsetWidth;
  nodo.classList.add(clase);
}

export function corto(n) {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
  if (Math.abs(v) >= 1000) return `$${(v / 1000).toFixed(1)}k`;
  return `$${Math.round(v)}`;
}

/** Saludo según la hora de la CDMX. */
export function saludo() {
  const hora = Number(new Intl.DateTimeFormat("es-MX", { timeZone: TIME_ZONE, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  if (hora < 12) return ["☀️", "Buenos días"];
  if (hora < 19) return ["🌤️", "Buenas tardes"];
  return ["🌙", "Buenas noches"];
}

// ---------- Imágenes de producto ------------------------------------------

/** Imágenes incluidas en /img (Fluent Emoji 3D de Microsoft, licencia MIT). */
export const IMAGENES = ["bacon", "bell", "birthday-cake", "bowl-with-spoon", "bubble-tea", "burrito", "cheese-wedge", "chocolate-bar", "clinking-glasses", "cookie", "cup-with-straw", "cut-of-meat", "doughnut", "droplet", "fire", "fork-and-knife-with-plate", "french-fries", "glass-of-milk", "green-salad", "hamburger", "hot-dog", "hot-pepper", "ice", "leafy-green", "lemon", "mushroom", "onion", "pie", "pizza", "poultry-leg", "sandwich", "shallow-pan-of-food", "shortcake", "soft-ice-cream", "taco", "takeout-box"];

const AUTO_IMAGEN = [
  [/hot ?dog|jocho/iu, "hot-dog"],
  [/boneless|alita|wing|tender|pollo frito|nugget/iu, "poultry-leg"],
  [/wrap|burrito/iu, "burrito"],
  [/taco/iu, "taco"],
  [/pizza/iu, "pizza"],
  [/s[aá]ndwich|torta|sammy/iu, "sandwich"],
  [/hamburg|burger|doble carne/iu, "hamburger"],
  [/aros|cebolla/iu, "onion"],
  [/papa|fries/iu, "french-fries"],
  [/limon/iu, "lemon"],
  [/agua/iu, "droplet"],
  [/t[eé] helado|frapp|boba/iu, "bubble-tea"],
  [/malteada|leche|shake/iu, "glass-of-milk"],
  [/refresco|soda|bebida/iu, "cup-with-straw"],
  [/coleslaw|col /iu, "leafy-green"],
  [/ensalada|c[eé]sar/iu, "green-salad"],
  [/brownie|chocolate/iu, "chocolate-bar"],
  [/cheesecake|pastel|shortcake/iu, "shortcake"],
  [/pay|pie/iu, "pie"],
  [/helado|nieve/iu, "soft-ice-cream"],
  [/galleta|cookie/iu, "cookie"],
  [/dona|donut/iu, "doughnut"],
  [/tocino|bacon/iu, "bacon"],
  [/carne|steak|arrachera/iu, "cut-of-meat"],
];
const IMAGEN_CATEGORIA = {
  hamburguesas: "hamburger", alitas: "poultry-leg", pollo: "poultry-leg", papas: "french-fries",
  bebidas: "cup-with-straw", ensaladas: "green-salad", postres: "shortcake",
};

/** Clave de la imagen incluida que mejor le queda a un producto. */
export function imagenAuto(nombre, categoria = "") {
  for (const [patron, clave] of AUTO_IMAGEN) if (patron.test(nombre)) return clave;
  return IMAGEN_CATEGORIA[normaliza(categoria)] || "fork-and-knife-with-plate";
}

/** URL de la imagen de un producto: su foto subida, la elegida o la automática. */
export function imagenProducto(p) {
  if (p.foto) return `/api/productos/${encodeURIComponent(p.id)}/foto?v=${encodeURIComponent(p.foto)}`;
  return `/img/${p.imagen && IMAGENES.includes(p.imagen) ? p.imagen : imagenAuto(p.nombre, p.categoria)}.webp`;
}

/** <img> de producto con carga diferida y respaldo si la foto falla. */
export function imgProducto(p, clase = "") {
  const img = el("img", { class: clase, src: imagenProducto(p), alt: "", loading: "lazy", decoding: "async", width: 144, height: 144 });
  img.addEventListener("error", () => {
    const respaldo = `/img/${imagenAuto(p.nombre, p.categoria)}.webp`;
    if (!img.src.endsWith(respaldo)) img.src = respaldo;
  }, { once: true });
  return img;
}

// ---------- Cocina ----------------------------------------------------------

export const ESTADOS_COCINA = {
  nueva: ["🔔 Nueva", "badge-info"],
  preparando: ["🔥 Preparando", "badge-warning"],
  lista: ["✅ Lista", "badge-success"],
  entregada: ["📦 Entregada", ""],
};

export function badgeCocina(estado) {
  const [texto, clase] = ESTADOS_COCINA[estado] || [estado || "—", ""];
  return el("span", { class: `badge ${clase}`, text: texto });
}

export const TIPO_ICONO = { "Comer aquí": "🍽️", "Para llevar": "🛍️", Domicilio: "🛵" };
