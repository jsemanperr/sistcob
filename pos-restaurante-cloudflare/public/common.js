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
    `Origen: ${order.origen}`,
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
    pad("IVA:", money.format(order.impuesto)),
    pad("TOTAL:", money.format(order.total)),
    `Pago: ${order.metodo_pago}`,
    rule,
    "CLIENTE",
    `Nombre: ${order.cliente_nombre}`,
    `Teléfono: ${order.cliente_telefono}`,
  );
  if (order.cliente_correo) lines.push(`Correo: ${order.cliente_correo}`);
  if (order.cliente_direccion) lines.push(`Dirección: ${order.cliente_direccion}`);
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
