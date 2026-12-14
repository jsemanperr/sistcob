// Pantalla para clientes: códigos en preparación y listos, más el menú en carrusel.
import { $, el, imgProducto, money, TIME_ZONE } from "./common.js";

let listosPrevios = null;
let sonido = false;
let audio = null;

function campana() {
  if (!sonido) return;
  try {
    audio ||= new AudioContext();
    const t = audio.currentTime;
    for (const [i, f] of [1046, 1318].entries()) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + i * 0.25);
      g.gain.exponentialRampToValueAtTime(0.3, t + i * 0.25 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.25 + 0.9);
      o.connect(g).connect(audio.destination);
      o.start(t + i * 0.25);
      o.stop(t + i * 0.25 + 1);
    }
  } catch {
    // Sin audio.
  }
}

const ficha = (o, nuevo) => el("div", { class: `tv-ficha${nuevo ? " nuevo" : ""}` },
  el("b", { class: "num", text: o.codigo }),
  el("span", { text: o.mesa ? `Mesa ${o.mesa}` : o.inicial }));

async function cargar() {
  try {
    const r = await fetch("/api/pantalla", { headers: { Accept: "application/json" } });
    if (!r.ok) return;
    const d = await r.json();
    $("#tienda").textContent = d.tienda;
    const previos = listosPrevios || new Set(d.listos.map((o) => o.codigo));
    const nuevos = d.listos.filter((o) => !previos.has(o.codigo));
    if (listosPrevios && nuevos.length) campana();
    listosPrevios = new Set(d.listos.map((o) => o.codigo));
    $("#preparando").replaceChildren(...(d.preparando.length ? d.preparando.map((o) => ficha(o, false)) : [el("p", { class: "tv-vacio", text: "Sin pedidos en preparación" })]));
    $("#listos").replaceChildren(...(d.listos.length ? d.listos.map((o) => ficha(o, nuevos.includes(o))) : [el("p", { class: "tv-vacio", text: "—" })]));
  } catch {
    // Se reintenta en el siguiente ciclo.
  }
}

async function menu() {
  try {
    const r = await fetch("/api/menu");
    const d = await r.json();
    const items = d.productos.filter((p) => !p.agotado);
    const tarjetas = items.map((p) => el("div", { class: "tv-plato" },
      imgProducto(p),
      el("div", {}, el("p", { text: p.nombre }), el("b", { class: "num", text: money.format(p.precio * (1 + d.configuracion.iva)) }))));
    // Se duplica la tira para que el carrusel sea continuo.
    $("#carrusel").replaceChildren(...tarjetas, ...tarjetas.map((t) => t.cloneNode(true)));
    $("#carrusel").style.setProperty("--dur", `${Math.max(items.length * 4, 30)}s`);
  } catch {
    // Sin menú, la pantalla sigue mostrando los pedidos.
  }
}

$("#tvSonido").addEventListener("click", () => {
  sonido = !sonido;
  $("#tvSonido").textContent = sonido ? "🔔 Sonido activo" : "🔕 Activar sonido";
  campana();
});

const reloj = () => {
  $("#tvReloj").textContent = new Intl.DateTimeFormat("es-MX", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" }).format(new Date());
};
reloj();
setInterval(reloj, 10_000);
menu();
setInterval(menu, 10 * 60_000);
cargar();
setInterval(cargar, 4000);
