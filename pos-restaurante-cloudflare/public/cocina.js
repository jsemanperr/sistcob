// Pantalla de cocina (KDS): comandas por estado, tiempos y aviso sonoro.
import { $, api, el, imgProducto, reanimar, setUnauthorizedHandler, showToast, TIME_ZONE, TIPO_ICONO } from "./common.js";

const SIGUIENTE = { nueva: ["preparando", "🔥 Empezar"], preparando: ["lista", "✅ Lista"], lista: ["entregada", "📦 Entregar"] };
const ANTERIOR = { preparando: "nueva", lista: "preparando", entregada: "lista" };
let vistas = new Set();
let primera = true;
let sonido = localStorage.getItem("kds_sonido") === "1";
let audio = null;
let diferencia = 0; // reloj del servidor - reloj local
let ultimo = null;
let porImagen = new Map();

setUnauthorizedHandler(() => {
  $("#aviso").hidden = false;
  $("#aviso").replaceChildren("Inicia sesión en la ", el("a", { href: "/restaurante", text: "caja" }), " para ver las comandas.");
});

function pintarSonido() {
  $("#sonido").textContent = sonido ? "🔔 Sonido" : "🔕 Sonido";
  $("#sonido").setAttribute("aria-pressed", String(sonido));
}

function campana() {
  if (!sonido) return;
  try {
    audio ||= new AudioContext();
    const t = audio.currentTime;
    for (const [i, f] of [880, 1175, 1568].entries()) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + i * 0.13);
      g.gain.exponentialRampToValueAtTime(0.25, t + i * 0.13 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.13 + 0.5);
      o.connect(g).connect(audio.destination);
      o.start(t + i * 0.13);
      o.stop(t + i * 0.13 + 0.55);
    }
  } catch {
    // Sin audio disponible.
  }
}

function minutos(desde) {
  return Math.max(0, (Date.now() + diferencia - new Date(desde).getTime()) / 60000);
}

function textoTiempo(m) {
  if (m < 1) return "ahora";
  if (m < 60) return `${Math.floor(m)} min`;
  return `${Math.floor(m / 60)} h ${Math.floor(m % 60)} min`;
}

async function mover(orden, estado) {
  try {
    await api(`/api/cocina/${encodeURIComponent(orden.id)}`, { method: "PATCH", body: JSON.stringify({ estado_cocina: estado }) });
    if (estado === "lista") showToast(`#${orden.codigo_recogida} lista para entregar.`);
    cargar();
  } catch (error) {
    showToast(error.message, true);
  }
}

function tarjeta(o, nueva) {
  const m = minutos(o.fecha);
  const nivel = o.estado_cocina === "lista" ? "ok" : m >= 20 ? "tarde" : m >= 10 ? "atento" : "ok";
  const [sig, textoSig] = SIGUIENTE[o.estado_cocina] || [];
  return el("article", { class: `comanda nivel-${nivel}${nueva ? " recien" : ""}`, "data-id": o.id },
    el("header", {},
      el("span", { class: "comanda-codigo", text: `#${o.codigo_recogida}` },
        o.simulada ? el("span", { class: "sim-tag", title: "Orden simulada de prueba", text: "🧪 prueba" }) : null),
      el("span", { class: "comanda-tiempo num", "data-desde": o.fecha, text: textoTiempo(m) })),
    el("p", { class: "comanda-quien" },
      `${TIPO_ICONO[o.tipo_servicio] || ""} ${o.tipo_servicio === "Comer aquí" && o.mesa ? `Mesa ${o.mesa}` : o.tipo_servicio}`,
      el("span", { class: "faint", text: ` · ${o.cliente_nombre}` })),
    el("ul", { class: "comanda-items" }, o.productos.map((p) =>
      el("li", {},
        el("span", { class: "comanda-img" }, imgProducto(porImagen.get(p.nombre) || { id: 0, nombre: p.nombre, categoria: "" })),
        el("b", { class: "num", text: `${p.cantidad}×` }),
        el("span", {}, p.nombre, p.modificadores.length ? el("small", { text: p.modificadores.join(" · ") }) : null)))),
    o.notas ? el("p", { class: "comanda-notas", text: `📝 ${o.notas}` }) : null,
    el("footer", {},
      ANTERIOR[o.estado_cocina] ? el("button", { type: "button", class: "btn btn-sm btn-ghost", title: "Regresar", "aria-label": "Regresar al estado anterior", text: "↩", onClick: () => mover(o, ANTERIOR[o.estado_cocina]) }) : el("span"),
      sig ? el("button", { type: "button", class: `btn btn-lg ${sig === "lista" ? "btn-success" : "btn-primary"}`, text: textoSig, onClick: () => mover(o, sig) }) : null));
}

async function cargar() {
  try {
    const data = await api("/api/cocina");
    $("#aviso").hidden = true;
    diferencia = new Date(data.ahora).getTime() - Date.now();
    const activas = data.ordenes.filter((o) => o.estado_cocina !== "entregada");
    const nuevas = activas.filter((o) => o.estado_cocina === "nueva" && !vistas.has(o.id));
    if (!primera && nuevas.length) {
      campana();
      showToast(nuevas.length === 1 ? `Nueva comanda #${nuevas[0].codigo_recogida}` : `${nuevas.length} comandas nuevas`);
      if (document.hidden && window.Notification?.permission === "granted") new window.Notification("Nueva comanda", { body: nuevas.map((o) => `#${o.codigo_recogida}`).join(", "), icon: "/img/bell.webp" });
    }
    const firma = JSON.stringify(data.ordenes.map((o) => [o.id, o.estado_cocina]));
    if (firma !== ultimo) {
      ultimo = firma;
      for (const estado of ["nueva", "preparando", "lista"]) {
        const lista = activas.filter((o) => o.estado_cocina === estado);
        $(`#n-${estado}`).textContent = String(lista.length);
        $(`#col-${estado}`).replaceChildren(...(lista.length ? lista.map((o) => tarjeta(o, !primera && !vistas.has(o.id))) : [el("p", { class: "kds-vacio", text: estado === "nueva" ? "Sin comandas nuevas 🎉" : "—" })]));
      }
      const entregadas = data.ordenes.filter((o) => o.estado_cocina === "entregada").slice(-8).reverse();
      $("#entregadas").replaceChildren(...entregadas.map((o) =>
        el("button", { type: "button", class: "chip", title: "Regresar a listas", text: `#${o.codigo_recogida} ↩`, onClick: () => mover(o, "lista") })));
    }
    for (const o of activas) vistas.add(o.id);
    $("#enCola").textContent = String(activas.filter((o) => o.estado_cocina !== "lista").length);
    $("#promedio").textContent = data.hoy.minutos_promedio === null ? "—" : `${data.hoy.minutos_promedio} min`;
    primera = false;
  } catch (error) {
    if (error.status !== 401) {
      $("#aviso").hidden = false;
      $("#aviso").textContent = `Sin conexión con el servidor: ${error.message}`;
    }
  }
}

function tic() {
  $("#reloj").textContent = new Intl.DateTimeFormat("es-MX", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date());
  for (const t of document.querySelectorAll("[data-desde]")) {
    const m = minutos(t.dataset.desde);
    t.textContent = textoTiempo(m);
    const card = t.closest(".comanda");
    if (card && !card.closest("[data-estado=lista]")) {
      const nivel = m >= 20 ? "tarde" : m >= 10 ? "atento" : "ok";
      if (!card.classList.contains(`nivel-${nivel}`)) {
        card.classList.remove("nivel-ok", "nivel-atento", "nivel-tarde");
        card.classList.add(`nivel-${nivel}`);
        if (nivel === "tarde") reanimar(card, "sacude");
      }
    }
  }
}

$("#sonido").addEventListener("click", () => {
  sonido = !sonido;
  localStorage.setItem("kds_sonido", sonido ? "1" : "0");
  pintarSonido();
  if (sonido) {
    campana();
    if (window.Notification && Notification.permission === "default") Notification.requestPermission();
  }
});

(async () => {
  pintarSonido();
  try {
    const menu = await api("/api/menu");
    $("#storeName").textContent = menu.configuracion.nombre_tienda;
    porImagen = new Map(menu.productos.map((p) => [p.nombre, p]));
  } catch {
    // Sin menú se usan las imágenes automáticas.
  }
  await cargar();
  setInterval(() => {
    if (!document.hidden) cargar();
  }, 5000);
  setInterval(tic, 1000);
  tic();
})();
