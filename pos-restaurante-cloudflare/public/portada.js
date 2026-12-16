// jsemanper.win: herramientas gratis de ciberseguridad.
// Checador de páginas, detector de links estafa, contraseñas y "lo que saben de ti".

const $ = (s, raiz = document) => raiz.querySelector(s);
const $$ = (s, raiz = document) => [...raiz.querySelectorAll(s)];
const quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const suave = () => (quieto ? "auto" : "smooth");

function el(etiqueta, props = {}, ...hijos) {
  const n = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "text") n.textContent = v;
    else if (k === "class") n.className = v;
    else n.setAttribute(k, v);
  }
  n.append(...hijos.filter((h) => h !== null && h !== undefined));
  return n;
}

function avisar(texto) {
  const a = $("#aviso");
  a.textContent = texto;
  a.hidden = false;
  clearTimeout(avisar.t);
  avisar.t = setTimeout(() => { a.hidden = true; }, 2600);
}

async function copiar(texto, mensaje = "Copiado 📋") {
  try {
    await navigator.clipboard.writeText(texto);
    avisar(mensaje);
  } catch {
    avisar("No se pudo copiar");
  }
}

// ---------- Fondo: red de puntos que sigue tu dedo ----------
const fondo = (() => {
  const lienzo = $("#red");
  const ctx = lienzo.getContext("2d");
  const dedo = { x: -9999, y: -9999 };
  const COLORES = [[34, 211, 238], [168, 85, 247], [244, 114, 182]];
  let puntos = [];
  let ancho = 0;
  let alto = 0;
  let modo = "red";
  let gotas = [];
  let corriendo = false;

  function medir() {
    const ppp = Math.min(devicePixelRatio || 1, 2);
    ancho = innerWidth;
    alto = innerHeight;
    lienzo.width = ancho * ppp;
    lienzo.height = alto * ppp;
    ctx.setTransform(ppp, 0, 0, ppp, 0, 0);
    const cuantos = Math.round(Math.min(95, Math.max(34, (ancho * alto) / 15000)));
    puntos = Array.from({ length: cuantos }, () => ({
      x: Math.random() * ancho,
      y: Math.random() * alto,
      vx: (Math.random() - 0.5) * 0.35,
      vy: (Math.random() - 0.5) * 0.35,
      r: Math.random() * 1.6 + 0.6,
      c: COLORES[Math.floor(Math.random() * COLORES.length)],
    }));
    gotas = Array.from({ length: Math.ceil(ancho / 16) }, () => Math.random() * -alto / 16);
  }

  function dibujarRed() {
    ctx.clearRect(0, 0, ancho, alto);
    const DIST = Math.min(150, ancho / 6);
    for (const p of puntos) {
      const dx = dedo.x - p.x;
      const dy = dedo.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d < 180 && d > 1) { p.vx += (dx / d) * 0.012; p.vy += (dy / d) * 0.012; }
      p.vx *= 0.992;
      p.vy *= 0.992;
      if (Math.hypot(p.vx, p.vy) < 0.12) { p.vx += (Math.random() - 0.5) * 0.04; p.vy += (Math.random() - 0.5) * 0.04; }
      p.x += p.vx;
      p.y += p.vy;
      if (p.x < -20) p.x = ancho + 20; else if (p.x > ancho + 20) p.x = -20;
      if (p.y < -20) p.y = alto + 20; else if (p.y > alto + 20) p.y = -20;
    }
    for (let i = 0; i < puntos.length; i += 1) {
      const a = puntos[i];
      for (let j = i + 1; j < puntos.length; j += 1) {
        const b = puntos[j];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < DIST) {
          ctx.strokeStyle = `rgba(${a.c[0]},${a.c[1]},${a.c[2]},${(1 - d / DIST) * 0.28})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      const dd = Math.hypot(a.x - dedo.x, a.y - dedo.y);
      if (dd < 190) {
        ctx.strokeStyle = `rgba(255,255,255,${(1 - dd / 190) * 0.35})`;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(dedo.x, dedo.y);
        ctx.stroke();
      }
      ctx.fillStyle = `rgba(${a.c[0]},${a.c[1]},${a.c[2]},0.9)`;
      ctx.beginPath();
      ctx.arc(a.x, a.y, a.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const GLIFOS = "アイウエオカキクケコサシスセソ0123456789JSEMANPER$#*+<>".split("");
  function dibujarMatrix() {
    ctx.fillStyle = "rgba(5,6,10,0.12)";
    ctx.fillRect(0, 0, ancho, alto);
    ctx.font = "15px ui-monospace, monospace";
    for (let i = 0; i < gotas.length; i += 1) {
      const y = gotas[i] * 16;
      ctx.fillStyle = Math.random() > 0.96 ? "#e9fff3" : "#22d3a0";
      ctx.fillText(GLIFOS[Math.floor(Math.random() * GLIFOS.length)], i * 16, y);
      if (y > alto && Math.random() > 0.975) gotas[i] = 0;
      gotas[i] += 1;
    }
  }

  function cuadro() {
    if (!corriendo) return;
    if (modo === "matrix") dibujarMatrix(); else dibujarRed();
    requestAnimationFrame(cuadro);
  }
  function arrancar() {
    if (corriendo) return;
    corriendo = true;
    requestAnimationFrame(cuadro);
  }

  medir();
  if (quieto) dibujarRed(); else arrancar();
  addEventListener("resize", () => { medir(); if (quieto) dibujarRed(); });
  addEventListener("pointermove", (e) => { dedo.x = e.clientX; dedo.y = e.clientY; }, { passive: true });
  addEventListener("pointerdown", (e) => { dedo.x = e.clientX; dedo.y = e.clientY; }, { passive: true });
  addEventListener("pointerleave", () => { dedo.x = -9999; dedo.y = -9999; });
  document.addEventListener("visibilitychange", () => {
    if (quieto) return;
    if (document.hidden) corriendo = false; else arrancar();
  });

  return {
    alternarMatrix() {
      modo = modo === "matrix" ? "red" : "matrix";
      ctx.clearRect(0, 0, ancho, alto);
      if (quieto) (modo === "matrix" ? dibujarMatrix : dibujarRed)();
      return modo === "matrix";
    },
  };
})();

// ---------- Efectos del encabezado ----------
function revolver(nodo, final, duracion = 1100) {
  if (quieto) { nodo.textContent = final; return Promise.resolve(); }
  const GLIFOS = "!<>-_\\/[]{}—=+*^?#01ABCDEFJKMNPRSTXZ";
  const inicio = performance.now();
  return new Promise((listo) => {
    function paso(t) {
      const avance = Math.min(1, (t - inicio) / duracion);
      const fijos = Math.floor(avance * final.length);
      nodo.textContent = final.split("").map((c, i) =>
        i < fijos || c === " " ? c : GLIFOS[Math.floor(Math.random() * GLIFOS.length)]).join("");
      if (avance < 1) requestAnimationFrame(paso); else { nodo.textContent = final; listo(); }
    }
    requestAnimationFrame(paso);
  });
}

function glitch() {
  const n = $("#nombre");
  n.classList.remove("glitch");
  void n.offsetWidth;
  n.classList.add("glitch");
}

async function roles() {
  const nodo = $("#rol");
  const lista = ["revisar tu página", "detectar links estafa", "crear contraseñas imposibles", "ver lo que saben de ti", "saber si te hackearon"];
  if (quieto) return;
  let i = 0;
  for (;;) {
    await esperar(2300);
    const actual = lista[i % lista.length];
    for (let k = actual.length; k >= 0; k -= 1) { nodo.textContent = actual.slice(0, k); await esperar(20); }
    i += 1;
    const siguiente = lista[i % lista.length];
    for (let k = 1; k <= siguiente.length; k += 1) { nodo.textContent = siguiente.slice(0, k); await esperar(46); }
  }
}

function contar(nodo, hasta) {
  const fin = Number(hasta) || 0;
  if (quieto || fin === 0) { nodo.textContent = fin.toLocaleString("es-MX"); return; }
  const inicio = performance.now();
  function paso(t) {
    const a = Math.min(1, (t - inicio) / 1400);
    nodo.textContent = Math.round(fin * (1 - (1 - a) ** 3)).toLocaleString("es-MX");
    if (a < 1) requestAnimationFrame(paso);
  }
  requestAnimationFrame(paso);
}

function confeti() {
  if (quieto) return;
  const colores = ["#22d3ee", "#a855f7", "#f472b6", "#34d399", "#fbbf24"];
  for (let i = 0; i < 70; i += 1) {
    const c = el("i", { class: "confeti" });
    c.style.left = `${Math.random() * 100}vw`;
    c.style.background = colores[i % colores.length];
    c.style.setProperty("--dx", `${(Math.random() - 0.5) * 200}px`);
    c.style.setProperty("--r", `${(Math.random() - 0.5) * 1440}deg`);
    c.style.setProperty("--t", `${1.8 + Math.random() * 1.6}s`);
    c.style.animationDelay = `${Math.random() * 0.4}s`;
    document.body.append(c);
    setTimeout(() => c.remove(), 4200);
  }
}

// =====================================================================
// 1. Checador de páginas
// =====================================================================
const FRASES = {
  "A+": "Blindada. Nada que envidiarle a un banco 🔒",
  A: "Muy bien protegida 💪",
  B: "Bien, pero se le ven unos huecos 👀",
  C: "Pasó de panzazo 😬",
  D: "Le falta bastante 😟",
  F: "Está en peligro 🚨 urge arreglarla",
};
const ICONO = { ok: "✅", aviso: "⚠️", mal: "❌" };
const CIRCUNFERENCIA = 2 * Math.PI * 52;
let revisando = false;
let ultimo = null;

function normalizar(texto) {
  const t = String(texto || "").trim().toLowerCase();
  if (!t) return "";
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(t) ? t : `https://${t}`).hostname.replace(/\.$/, "");
  } catch {
    return "";
  }
}

function linea(texto, clase = "") {
  const li = el("li", { class: clase, text: texto });
  $("#lineas").append(li);
  return li;
}

async function revisar(sitio) {
  const dominio = normalizar(sitio);
  const form = $("#formChecador");
  if (!dominio || !dominio.includes(".")) {
    form.classList.remove("error");
    void form.offsetWidth;
    form.classList.add("error");
    avisar("Escribe un dominio, por ejemplo: mitienda.com");
    return;
  }
  if (revisando) return;
  revisando = true;
  $("#sitio").value = dominio;
  $("#btnRevisar").disabled = true;
  $("#resultado").hidden = true;
  $("#lineas").replaceChildren();
  $("#terminal").hidden = false;
  $("#terminal").scrollIntoView({ behavior: suave(), block: "center" });

  const pasos = [
    "resolviendo DNS", "conectando por HTTPS", "probando http → https", "leyendo cabeceras de seguridad",
    "revisando correo: SPF y DMARC", "buscando DNSSEC y CAA", "calculando calificación",
  ];
  linea(`$ checar ${dominio}`, "cmd");
  const peticion = fetch(`/api/escaneo?sitio=${encodeURIComponent(dominio)}`, { headers: { Accept: "application/json" } })
    .then(async (r) => ({ ok: r.ok, datos: await r.json().catch(() => ({})) }))
    .catch(() => ({ ok: false, datos: { error: "No hay conexión. Revisa tu internet." } }));

  let terminado = false;
  peticion.then(() => { terminado = true; });
  let anterior = null;
  for (const [i, paso] of pasos.entries()) {
    if (anterior) { anterior.classList.remove("trab"); anterior.textContent = `✔ ${anterior.dataset.t}`; anterior.classList.add("ok"); }
    anterior = linea(`→ ${paso}…`, "trab");
    anterior.dataset.t = paso;
    await esperar(terminado ? 140 : 380 + i * 40);
  }
  const { ok, datos } = await peticion;
  anterior.classList.remove("trab");
  if (!ok) {
    anterior.textContent = `✖ ${datos.error || "No se pudo revisar."}`;
    anterior.classList.add("mal");
  } else {
    anterior.textContent = `✔ ${anterior.dataset.t}`;
    anterior.classList.add("ok");
    linea(`listo: ${datos.calificacion} (${datos.puntos}/100)${datos.guardado ? " · revisada hace poco" : ""}`, "ok");
    await esperar(350);
    mostrar(datos);
    history.replaceState(null, "", `/herramientas?sitio=${encodeURIComponent(dominio)}#checador`);
    if (!datos.guardado) actualizarTotal(1);
  }
  $("#btnRevisar").disabled = false;
  revisando = false;
}

function mostrar(d) {
  ultimo = d;
  const caja = $("#resultado");
  caja.dataset.grado = d.calificacion.replace("+", "");
  caja.hidden = false;
  $("#resDominio").textContent = d.dominio;
  $("#resFrase").textContent = FRASES[d.calificacion] || "";
  $("#resRevisado").textContent = d.guardado ? "resultado · revisada hace unos minutos" : "resultado · recién revisada";
  const orden = { mal: 0, aviso: 1, ok: 2 };
  const lista = [...d.revisiones].sort((a, b) => orden[a.estado] - orden[b.estado]);
  const cuenta = { ok: 0, aviso: 0, mal: 0 };
  for (const r of lista) cuenta[r.estado] += 1;
  $("#resConteo").replaceChildren(
    el("span", { text: `✅ ${cuenta.ok} bien` }),
    el("span", { text: `⚠️ ${cuenta.aviso} mejorables` }),
    el("span", { text: `❌ ${cuenta.mal} mal` }),
  );
  $("#ctaAyuda").hidden = ["A+", "A"].includes(d.calificacion);
  $("#lista").replaceChildren(...lista.map((r, i) => {
    const li = el("li", { class: r.estado, style: `animation-delay:${Math.min(i * 60, 900)}ms` },
      el("div", { class: "tit" }, el("span", { text: ICONO[r.estado], "aria-hidden": "true" }), el("span", { text: r.titulo })),
      el("p", { class: "det", text: r.detalle }));
    if (r.consejo) li.append(el("details", {}, el("summary", { text: "Cómo arreglarlo" }), el("p", { text: r.consejo })));
    return li;
  }));

  const arco = $("#arco");
  arco.style.strokeDasharray = String(CIRCUNFERENCIA);
  arco.style.strokeDashoffset = String(CIRCUNFERENCIA);
  const letra = $("#letra");
  letra.textContent = d.calificacion;
  letra.classList.remove("salta");
  requestAnimationFrame(() => requestAnimationFrame(() => {
    arco.style.strokeDashoffset = String(CIRCUNFERENCIA * (1 - d.puntos / 100));
    letra.classList.add("salta");
  }));
  contar($("#puntos"), d.puntos);
  caja.scrollIntoView({ behavior: suave(), block: "start" });
  if (["A+", "A"].includes(d.calificacion)) confeti();
}

async function compartir() {
  if (!ultimo) return;
  const url = `https://jsemanper.win/herramientas?sitio=${encodeURIComponent(ultimo.dominio)}`;
  const texto = ["A+", "A"].includes(ultimo.calificacion)
    ? `${ultimo.dominio} sacó ${ultimo.calificacion} en seguridad 🔒😎 ¿Y tu página?`
    : `${ultimo.dominio} sacó ${ultimo.calificacion} en seguridad 😬 ¿La tuya sale mejor?`;
  try {
    if (navigator.share) { await navigator.share({ title: "¿Qué tan segura es tu página?", text: texto, url }); return; }
    await copiar(`${texto} ${url}`, "Copiado 📋 pégalo donde quieras");
  } catch (e) {
    if (e?.name !== "AbortError") avisar("No se pudo compartir");
  }
}

let total = 0;
function actualizarTotal(mas = 0) {
  total += mas;
  const n = $("#totalRevisadas");
  if (mas) n.textContent = total.toLocaleString("es-MX"); else contar(n, total);
}
async function cargarTotal() {
  try {
    const r = await fetch("/api/escaneo?stats=1");
    if (r.ok) total = (await r.json()).total || 0;
  } catch {
    // Sin estadística no pasa nada.
  }
  actualizarTotal();
}

// =====================================================================
// 2. Detector de links estafa (se analiza aquí; nunca se abre el link)
// =====================================================================
const MARCAS = {
  BBVA: { claves: ["bbva", "bancomer"], oficiales: ["bbva.mx", "bbva.com", "bbvanetcash.mx"] },
  Banamex: { claves: ["banamex", "citibanamex"], oficiales: ["banamex.com", "citibanamex.com"] },
  Santander: { claves: ["santander"], oficiales: ["santander.com.mx", "santander.com"] },
  Banorte: { claves: ["banorte"], oficiales: ["banorte.com"] },
  HSBC: { claves: ["hsbc"], oficiales: ["hsbc.com.mx", "hsbc.com"] },
  "Banco Azteca": { claves: ["bancoazteca", "azteca"], oficiales: ["bancoazteca.com.mx", "tvazteca.com"] },
  "Nu": { claves: ["nubank", "nu-mexico", "numexico"], oficiales: ["nu.com.mx", "nubank.com.br"] },
  "Mercado Libre": { claves: ["mercadolibre", "mercadoiibre", "mercado-libre"], oficiales: ["mercadolibre.com.mx", "mercadolibre.com"] },
  "Mercado Pago": { claves: ["mercadopago", "mercado-pago"], oficiales: ["mercadopago.com.mx", "mercadopago.com"] },
  Amazon: { claves: ["amazon"], oficiales: ["amazon.com.mx", "amazon.com", "amazon.es"] },
  PayPal: { claves: ["paypal"], oficiales: ["paypal.com"] },
  Netflix: { claves: ["netflix"], oficiales: ["netflix.com"] },
  Apple: { claves: ["apple", "icloud", "appleid"], oficiales: ["apple.com", "icloud.com"] },
  WhatsApp: { claves: ["whatsapp"], oficiales: ["whatsapp.com", "whatsapp.net", "wa.me"] },
  Facebook: { claves: ["facebook"], oficiales: ["facebook.com", "fb.com", "fb.me"] },
  Instagram: { claves: ["instagram"], oficiales: ["instagram.com"] },
  TikTok: { claves: ["tiktok"], oficiales: ["tiktok.com"] },
  Google: { claves: ["google", "gmail"], oficiales: ["google.com", "google.com.mx", "gmail.com", "youtube.com"] },
  Microsoft: { claves: ["microsoft", "outlook", "hotmail", "office365"], oficiales: ["microsoft.com", "live.com", "outlook.com", "office.com"] },
  DHL: { claves: ["dhl"], oficiales: ["dhl.com", "dhl.com.mx"] },
  FedEx: { claves: ["fedex"], oficiales: ["fedex.com"] },
  Estafeta: { claves: ["estafeta"], oficiales: ["estafeta.com"] },
  "Correos de México": { claves: ["correosdemexico", "correos-mexico", "sepomex"], oficiales: ["correosdemexico.gob.mx"] },
  SAT: { claves: ["sat-", "-sat", "satmx", "sat.gob"], oficiales: ["sat.gob.mx"] },
  IMSS: { claves: ["imss"], oficiales: ["imss.gob.mx"] },
  CFE: { claves: ["cfe"], oficiales: ["cfe.mx", "cfe.gob.mx"] },
  Telcel: { claves: ["telcel"], oficiales: ["telcel.com", "mitelcel.com"] },
  "AT&T": { claves: ["att-", "attmx"], oficiales: ["att.com.mx", "att.com"] },
  Spotify: { claves: ["spotify"], oficiales: ["spotify.com"] },
  Coppel: { claves: ["coppel"], oficiales: ["coppel.com", "bancoppel.com"] },
  Liverpool: { claves: ["liverpool"], oficiales: ["liverpool.com.mx"] },
  Elektra: { claves: ["elektra"], oficiales: ["elektra.com.mx"] },
  Oxxo: { claves: ["oxxo", "spinbyoxxo"], oficiales: ["oxxo.com", "spinbyoxxo.com.mx"] },
  Walmart: { claves: ["walmart", "bodegaaurrera"], oficiales: ["walmart.com.mx", "bodegaaurrera.com.mx", "walmart.com"] },
  Steam: { claves: ["steam", "steamcommunity"], oficiales: ["steampowered.com", "steamcommunity.com"] },
};
const ACORTADORES = new Set(["bit.ly", "tinyurl.com", "cutt.ly", "t.co", "is.gd", "rb.gy", "shorturl.at", "ow.ly", "goo.su", "tiny.cc", "rebrand.ly", "s.id", "t.ly", "bitly.ws", "v.gd", "shorturl.me", "lnkd.in", "acortar.link", "n9.cl", "u.to", "qrco.de"]);
const TLD_RIESGO = new Set(["xyz", "top", "click", "icu", "buzz", "cyou", "sbs", "lol", "monster", "cfd", "rest", "bond", "zip", "mov", "gq", "tk", "ml", "cf", "ga", "work", "support", "live", "shop", "online", "site", "store", "fun", "vip", "info", "cam", "quest"]);
const GANCHOS = ["login", "verifica", "verify", "seguridad", "security", "actualiza", "update", "suspend", "bloque", "premio", "ganaste", "reembolso", "paquete", "retenid", "entrega", "pago", "pendiente", "confirma", "token", "cuenta", "account", "regalo", "promo", "gratis", "bono"];
const DOBLES = new Set(["com.mx", "org.mx", "gob.mx", "edu.mx", "net.mx", "com.ar", "com.br", "com.co", "com.pe", "co.uk", "com.es", "com.au"]);

function registrable(host) {
  const p = host.split(".");
  if (p.length <= 2) return host;
  return DOBLES.has(p.slice(-2).join(".")) ? p.slice(-3).join(".") : p.slice(-2).join(".");
}

const sinTrucos = (s) => s.toLowerCase().replace(/0/g, "o").replace(/1/g, "l").replace(/3/g, "e").replace(/4/g, "a")
  .replace(/5/g, "s").replace(/7/g, "t").replace(/rn/g, "m").replace(/vv/g, "w");

export function extraerLinks(texto) {
  const crudo = String(texto || "").slice(0, 2000);
  const re = /\b((?:https?:\/\/)?(?:(?:\d{1,3}\.){3}\d{1,3}|(?:[a-z0-9¡-￿](?:[a-z0-9¡-￿-]{0,61}[a-z0-9¡-￿])?\.)+[a-z¡-￿]{2,})(?::\d{2,5})?(?:[/?#][^\s<>"'”“]*)?)/giu;
  const vistos = new Set();
  const salida = [];
  for (const m of crudo.matchAll(re)) {
    const original = m[1].replace(/[.,;:!?)\]]+$/u, "");
    let url;
    try { url = new URL(/^https?:\/\//iu.test(original) ? original : `http://${original}`); } catch { continue; }
    if (!/\.[a-z¡-￿]{2,}$/iu.test(url.hostname) && !/^\d+\.\d+\.\d+\.\d+$/u.test(url.hostname)) continue;
    if (vistos.has(url.href)) continue;
    vistos.add(url.href);
    salida.push({ original, url, conEsquema: /^https?:\/\//iu.test(original) });
    if (salida.length >= 3) break;
  }
  return salida;
}

export function analizarLink({ original, url, conEsquema }) {
  const host = url.hostname.toLowerCase();
  const base = /^\d+\.\d+\.\d+\.\d+$/u.test(host) ? host : registrable(host);
  const senales = [];
  const agrega = (nivel, texto) => senales.push({ nivel, texto });
  let oficialDe = null;

  for (const [marca, info] of Object.entries(MARCAS)) {
    const esOficial = info.oficiales.some((o) => host === o || host.endsWith(`.${o}`));
    if (esOficial) { oficialDe = marca; break; }
  }
  if (!oficialDe && (host === "gob.mx" || host.endsWith(".gob.mx"))) oficialDe = "el Gobierno de México";
  if (!oficialDe) {
    const plano = sinTrucos(host.replace(/^www\./u, ""));
    for (const [marca, info] of Object.entries(MARCAS)) {
      if (info.claves.some((c) => plano.includes(c))) {
        const conTrucos = !info.claves.some((c) => host.includes(c));
        agrega("alto", conTrucos
          ? `Imita a ${marca} cambiando letras por números o similares.`
          : `Usa el nombre de ${marca}, pero no es su página oficial (${info.oficiales[0]}).`);
        break;
      }
    }
  }
  if (/^\d+\.\d+\.\d+\.\d+$/u.test(host)) agrega("alto", "Es una dirección IP en vez de un nombre: las páginas serias no hacen eso.");
  if (host.includes("xn--")) agrega("alto", "Usa letras de otros alfabetos que se ven iguales a las normales (ataque homógrafo).");
  if (url.username || original.includes("@")) agrega("alto", "Tiene una @ en el link: lo que va antes es para engañar, el destino real va después.");
  if (url.port) agrega("medio", `Usa un puerto raro (:${url.port}).`);
  if (ACORTADORES.has(base) || ACORTADORES.has(host)) agrega("medio", "Es un link acortado: no se ve a dónde te lleva en realidad.");
  const tld = host.split(".").pop();
  if (TLD_RIESGO.has(tld) && !oficialDe) agrega("medio", `Termina en .${tld}, una terminación muy usada en estafas por ser barata.`);
  if (conEsquema && url.protocol === "http:") agrega("medio", "No usa conexión segura (http sin candado).");
  if (host.split(".").length > 4) agrega("medio", "Tiene demasiados subdominios, un truco para esconder el dominio real.");
  if (!host.includes("xn--") && (base.match(/-/gu) || []).length >= 2) agrega("bajo", "El dominio tiene muchos guiones, típico de páginas falsas.");
  if (host.length > 40) agrega("bajo", "El dominio es larguísimo, otro truco para confundir.");
  const ruta = `${host}${url.pathname}${url.search}`.toLowerCase();
  const ganchos = GANCHOS.filter((g) => ruta.includes(g));
  if (ganchos.length && !oficialDe) agrega(ganchos.length > 1 ? "medio" : "bajo", `Usa palabras gancho: ${ganchos.slice(0, 3).join(", ")}.`);
  return { host, base, oficialDe, senales };
}

const PESO = { alto: 45, medio: 20, bajo: 8 };
function veredicto(puntos, oficialDe) {
  if (oficialDe && puntos < 45) return { clase: "seguro", emoji: "✅", titulo: `Es la página oficial de ${oficialDe}`, sub: "Aun así, nunca des tu NIP ni códigos por mensaje." };
  if (puntos >= 60) return { clase: "estafa", emoji: "🚨", titulo: "Muy probablemente es estafa", sub: "No lo abras, no des datos y bórralo." };
  if (puntos >= 25) return { clase: "cuidado", emoji: "⚠️", titulo: "Ten mucho cuidado", sub: "Tiene señales raras. Mejor entra escribiendo la dirección oficial tú mismo." };
  return { clase: "seguro", emoji: "🙂", titulo: "No vemos señales de estafa", sub: "Eso no garantiza nada: si te pide datos o dinero, desconfía." };
}

async function revisarLinks(texto) {
  const caja = $("#resLinks");
  const links = extraerLinks(texto);
  if (!links.length) {
    caja.replaceChildren(el("p", { class: "vacio", text: "No encontré ningún link en lo que pegaste 🤔" }));
    return;
  }
  $("#btnLink").disabled = true;
  caja.replaceChildren(...links.map((l) => el("div", { class: "veredicto cargando" },
    el("p", { class: "v-link", text: l.original }), el("p", { class: "v-tit", text: "Analizando…" }))));
  caja.scrollIntoView({ behavior: suave(), block: "nearest" });

  const tarjetas = await Promise.all(links.map(async (l) => {
    const a = analizarLink(l);
    let info = null;
    try {
      const r = await fetch(`/api/dominio?d=${encodeURIComponent(a.host)}`, { headers: { Accept: "application/json" } });
      if (r.ok) info = await r.json();
    } catch {
      // Sin datos del dominio se sigue con el análisis local.
    }
    if (info?.existe === false) a.senales.unshift({ nivel: "medio", texto: "Ese dominio ya ni existe: pudo ser de una estafa que ya tumbaron." });
    if (Number.isFinite(info?.dias) && !a.oficialDe) {
      if (info.dias < 30) a.senales.unshift({ nivel: "alto", texto: `El dominio se creó hace apenas ${info.dias} día${info.dias === 1 ? "" : "s"}. Las estafas usan dominios recién hechos.` });
      else if (info.dias < 180) a.senales.unshift({ nivel: "medio", texto: `El dominio es nuevo: se creó hace ${Math.round(info.dias / 30)} meses.` });
    }
    const rango = { alto: 0, medio: 1, bajo: 2 };
    a.senales.sort((x, y) => rango[x.nivel] - rango[y.nivel]);
    const puntos = a.senales.reduce((s, x) => s + PESO[x.nivel], 0);
    const v = veredicto(puntos, a.oficialDe);
    const lista = a.senales.length
      ? a.senales.map((s) => el("li", { class: s.nivel, text: `${s.nivel === "alto" ? "🔴" : s.nivel === "medio" ? "🟠" : "🟡"} ${s.texto}` }))
      : [el("li", { class: "bien", text: "🟢 No encontramos trucos conocidos en este link." })];
    if (Number.isFinite(info?.dias) && info.dias >= 180) {
      const anios = info.dias / 365;
      lista.push(el("li", { class: "bien", text: `🟢 El dominio existe desde hace ${anios >= 1 ? `${anios.toFixed(anios < 2 ? 1 : 0)} años` : `${Math.round(info.dias / 30)} meses`}.` }));
    }
    return el("div", { class: `veredicto ${v.clase}` },
      el("div", { class: "v-cabeza" },
        el("span", { class: "v-emoji", text: v.emoji, "aria-hidden": "true" }),
        el("div", {}, el("p", { class: "v-tit", text: v.titulo }), el("p", { class: "v-sub", text: v.sub }))),
      el("p", { class: "v-link" }, el("span", { text: "Dominio real: " }), el("b", { text: a.base })),
      el("ul", { class: "senales" }, ...lista));
  }));
  caja.replaceChildren(...tarjetas);
  $("#btnLink").disabled = false;
}

// =====================================================================
// 3. Contraseñas (todo local)
// =====================================================================
const PALABRAS = ("agua aire alba alto amigo ancla angel arbol arco arena arroz astro atlas avion azul " +
  "baile balon banco barco barro bello beso bici bosque bota brazo brisa bruja buho burro " +
  "cabra cacao cafe caja calle calma cama camino campo canto carta casa cebra cerro chile cielo cine " +
  "circo ciudad clave cobre coco cohete color cometa conejo copa coral corona costa cueva cumbre " +
  "dado dama delfin diente disco doble dragon duna eco elote enano escudo espejo estrella faro feliz " +
  "fiesta flecha flor foca fresa fruta fuego fuerte gafas galleta gallo ganso gato gema genio gigante " +
  "girasol globo gorila gota grano grillo guante guitarra helado hielo hierro hoja hongo horno huevo " +
  "isla jaguar jardin jarra joya juego jugo kiwi lago lapiz laser lava leon libro lima limon lince " +
  "llama lluvia lobo loco loro luna lunes mago maiz mango mano manta mapa mar marco mesa metal miel " +
  "mina mono monte mora mosca motor mundo nave negro nido niebla nieve noche norte nube nuez oasis " +
  "ola oro oso ostra otono oveja pajaro palma pan panda papel parque pasto pato pera perro piano " +
  "piedra pila pino pirata planeta plata playa pluma polvo poncho puente puerta pulpo queso radio " +
  "rana rayo reina reloj remo rio roble robot roca rojo rosa rueda ruta sable sal salsa selva " +
  "silla sol sombra sopa suave tabla taco tambor tango tarde taza tejon tela tierra tigre tinta " +
  "tomate torre tren trigo trueno tucan tunel uva vaca valle vapor vela verde viento vino violin " +
  "volcan yate yoyo zafiro zebra zorro " +
  "abeja abrigo acero aguila ajedrez ajo alce aldea alga almeja ancho anillo antena anzuelo apio arana arcilla ardilla arpa atun aurora avena ballena bambu bandera barba bateria baul bigote bisonte boca bolsa bombero borde botella brujula bufanda burbuja caballo cactus cadena calabaza camello campana canoa cangrejo canica capa caracol carbon castillo cebolla cedro cereza chango charco chispa chocolate ciervo cinta cisne clavo cobija cocina codo cofre cohete colibri collar comal concha cordero corneta cuaderno cuerda cuervo cupula dardo dedo desierto diamante disfraz domingo duende durazno elefante enchilada espada esponja establo faisan farol fideo flamenco foco fogata fresno frijol gacela galaxia garza gaviota gelatina geranio gis glaciar gorra granja grulla guayaba gusano halcon hamaca harina hiena higo hilo hipo hormiga hueso huracan iglesia iman imperio insecto invierno jabon jalea jamon jardinero jirafa juguete junio kayak ladrillo lagartija lamina lampara lana langosta lazo lechuga lenteja lienzo lirio lodo lombriz lucero machete madera maleta mamut mandarina mantel manzana mapache maraca mariposa martillo mascara medusa melon menta mercado meteoro mezcal micro milpa mochila molino moneda morsa mostaza muela muneca murcielago musgo naranja narval nopal nutria oceano ocelote olivo olla orca orquidea oruga pala paleta paloma panal pantera papalote paraguas pasillo pastel patio pavo payaso pecera pedal peine pelota pepino perla pez pimienta pinata pinguino pinza pirinola pizarra plancha platano pozole pradera pulga puma quetzal rabano raiz rama raton rebozo red refresco regla resorte retrato rinoceronte risa rodilla rubi sandia sapo sarape semilla serpiente sierra sirena sobre sombrero sonaja submarino taladro tamal tapete tarro tecla tejado telefono termo tiburon tijera timon tiza tlacuache toalla tornado tortuga tostada trapo trebol trompeta tuerca uniforme urraca vainilla vaquero vaso velero ventana venado vereda vibora vidrio vitral yegua yeso yunque zanahoria zapato zarza zocalo").split(" ").filter((p, i, t) => t.indexOf(p) === i);
const COMUNES = new Set(("123456 123456789 12345678 12345 1234567 1234567890 111111 000000 123123 654321 " +
  "password password1 contraseña contrasena qwerty qwerty123 abc123 iloveyou teamo teamo123 admin " +
  "admin123 welcome monkey dragon letmein football futbol america chivas pumas cruzazul mexico " +
  "mexico123 princesa amor amorcito familia 1q2w3e4r asdfgh zxcvbnm qazwsx 123qwe passw0rd hola " +
  "hola123 jesus dios cristo samsung iphone").split(" "));
const FILAS = ["qwertyuiop", "asdfghjklñ", "zxcvbnm", "1234567890", "abcdefghijklmnopqrstuvwxyz"];

function azar(max) {
  const lim = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= lim);
  return buf[0] % max;
}

const juegos = { may: "ABCDEFGHJKLMNPQRSTUVWXYZ", min: "abcdefghijkmnopqrstuvwxyz", num: "23456789", sim: "!#$%&*+-=?@^_~" };
let modoPass = "clave";

function generarClave() {
  const usar = [["may", "#optMay"], ["min", "#optMin"], ["num", "#optNum"], ["sim", "#optSim"]].filter(([, s]) => $(s).checked).map(([k]) => juegos[k]);
  if (!usar.length) { $("#optMin").checked = true; usar.push(juegos.min); }
  const largo = Number($("#largo").value);
  const todos = usar.join("");
  const chars = usar.map((j) => j[azar(j.length)]);
  while (chars.length < largo) chars.push(todos[azar(todos.length)]);
  for (let i = chars.length - 1; i > 0; i -= 1) { const j = azar(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return { texto: chars.join(""), bits: largo * Math.log2(todos.length) };
}

function generarFrase() {
  const n = Number($("#palabras").value);
  const palabras = Array.from({ length: n }, () => {
    const p = PALABRAS[azar(PALABRAS.length)];
    return p[0].toUpperCase() + p.slice(1);
  });
  const numero = String(azar(90) + 10);
  return { texto: `${palabras.join("-")}-${numero}`, bits: n * Math.log2(PALABRAS.length) + Math.log2(90) };
}

function nuevoPass() {
  const { texto, bits } = modoPass === "clave" ? generarClave() : generarFrase();
  const salida = $("#passSalida");
  if (quieto) salida.textContent = texto; else revolver(salida, texto, 500);
  pintarBarra($("#genBarra"), bits);
  $("#genInfo").textContent = `${Math.round(bits)} bits · adivinarla tomaría ${tiempoTexto(bits)}`;
}

export function tiempoTexto(bits) {
  const segundos = 2 ** bits / 2 / 1e10; // 10 mil millones de intentos por segundo
  const n = (v, uno, varios) => { const r = Math.max(1, Math.round(v)); return `${r.toLocaleString("es-MX")} ${r === 1 ? uno : varios}`; };
  if (segundos < 1) return "menos de un segundo";
  if (segundos < 60) return n(segundos, "segundo", "segundos");
  if (segundos < 3600) return n(segundos / 60, "minuto", "minutos");
  if (segundos < 86400) return n(segundos / 3600, "hora", "horas");
  if (segundos < 86400 * 30) return n(segundos / 86400, "día", "días");
  const anios = segundos / (86400 * 365);
  if (anios < 1) return n(segundos / (86400 * 30), "mes", "meses");
  if (anios < 1000) return n(anios, "año", "años");
  if (anios < 1e6) return n(anios / 1000, "mil años", "mil años");
  if (anios < 1.4e10) return n(anios / 1e6, "millón de años", "millones de años");
  return "más que la edad del universo 🤯";
}

function pintarBarra(barra, bits) {
  const pct = Math.max(4, Math.min(100, (bits / 100) * 100));
  barra.style.width = `${pct}%`;
  barra.dataset.nivel = bits < 35 ? "mal" : bits < 60 ? "regular" : bits < 80 ? "bien" : "top";
}

export function evaluar(pass) {
  const notas = [];
  if (!pass) return { bits: 0, notas };
  const baja = pass.toLowerCase();
  let pool = 0;
  if (/[a-zñ]/u.test(pass)) pool += 27;
  if (/[A-ZÑ]/u.test(pass)) pool += 27;
  if (/\d/u.test(pass)) pool += 10;
  if (/[^a-zA-ZñÑ\d]/u.test(pass)) pool += 33;
  let bits = pass.length * Math.log2(Math.max(pool, 2));

  if (COMUNES.has(baja) || COMUNES.has(baja.replace(/\d+$/u, ""))) {
    bits = Math.min(bits, 8);
    notas.push(["mal", "Está entre las más usadas del mundo: es de las primeras que prueban."]);
  }
  if (/(.)\1{2,}/u.test(pass)) { bits -= 10; notas.push(["mal", "Repite el mismo carácter varias veces."]); }
  if (FILAS.some((f) => { for (let i = 0; i + 4 <= baja.length; i += 1) { if (f.includes(baja.slice(i, i + 4))) return true; } return false; })) {
    bits -= 15;
    notas.push(["mal", "Tiene secuencias del teclado o del abecedario (1234, qwer, abcd)."]);
  }
  if (/(19|20)\d{2}/u.test(pass)) { bits -= 6; notas.push(["aviso", "Trae un año: muchas veces es un cumpleaños fácil de adivinar."]); }
  const palabra = PALABRAS.find((p) => p.length >= 4 && baja.includes(p));
  if (palabra && pass.length < 16) { bits -= 8; notas.push(["aviso", "Usa una palabra común del diccionario."]); }
  if (pass.length < 8) notas.push(["mal", "Es muy corta: usa por lo menos 12 caracteres."]);
  else if (pass.length < 12) notas.push(["aviso", "Mejor si tiene 12 caracteres o más."]);
  else notas.push(["ok", `Buen largo: ${pass.length} caracteres.`]);
  const tipos = [/[a-zñ]/u, /[A-ZÑ]/u, /\d/u, /[^a-zA-ZñÑ\d]/u].filter((r) => r.test(pass)).length;
  notas.push(tipos >= 3 ? ["ok", "Mezcla distintos tipos de caracteres."] : ["aviso", "Mezcla mayúsculas, números o símbolos."]);
  return { bits: Math.max(0, bits), notas };
}

function revisarMiPass() {
  const pass = $("#miPass").value;
  const { bits, notas } = evaluar(pass);
  pintarBarra($("#miBarra"), pass ? bits : 0);
  $("#miTiempo").textContent = pass
    ? `Una computadora potente la adivinaría en: ${tiempoTexto(bits)}`
    : "Escribe para ver cuánto tardarían en adivinarla.";
  $("#miLista").replaceChildren(...notas.map(([n, t]) => el("li", { class: `nota-${n}`, text: `${ICONO[n]} ${t}` })));
  $("#btnFiltrada").disabled = !pass;
  $("#filtrada").textContent = "";
  $("#filtrada").className = "filtrada";
}

async function revisarFiltrada() {
  const pass = $("#miPass").value;
  if (!pass) return;
  const salida = $("#filtrada");
  salida.className = "filtrada";
  salida.textContent = "Buscando en más de 900 millones de contraseñas filtradas…";
  try {
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(pass)))]
      .map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    const r = await fetch(`/api/filtrada?p=${hash.slice(0, 5)}`);
    if (!r.ok) throw new Error();
    const resto = hash.slice(5);
    const fila = (await r.text()).split("\n").find((l) => l.startsWith(resto));
    const veces = fila ? Number(fila.split(":")[1]) : 0;
    if (veces > 0) {
      salida.className = "filtrada mal";
      salida.textContent = `🚨 Esta contraseña apareció ${veces.toLocaleString("es-MX")} veces en hackeos. Cámbiala hoy en todos lados donde la uses.`;
    } else {
      salida.className = "filtrada ok";
      salida.textContent = "✅ No aparece en ninguna filtración conocida. Aun así, no la repitas en varias páginas.";
    }
  } catch {
    salida.textContent = "No se pudo revisar ahorita. Intenta en un momento.";
  }
}

// =====================================================================
// 4. Lo que una página sabe de ti
// =====================================================================
const BANDERAS = (cc) => (cc && /^[A-Z]{2}$/u.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 127397 + c.charCodeAt(0))) : "🌐");

function dispositivo(ua) {
  let so = "Desconocido";
  let m;
  if ((m = /iPhone OS (\d+)[_.](\d+)/u.exec(ua))) so = `iPhone · iOS ${m[1]}.${m[2]}`;
  else if ((m = /iPad.*OS (\d+)[_.](\d+)/u.exec(ua))) so = `iPad · iPadOS ${m[1]}.${m[2]}`;
  else if ((m = /Android (\d+(?:\.\d+)?)/u.exec(ua))) {
    const modelo = /Android [^;]+;\s*([^;)]+?)(?:\s+Build|\))/u.exec(ua)?.[1];
    so = `Android ${m[1]}${modelo && !/^(K|wv)$/u.test(modelo) ? ` · ${modelo}` : ""}`;
  } else if (/Windows NT 10/u.test(ua)) so = "Windows 10/11";
  else if ((m = /Mac OS X (\d+)[_.](\d+)/u.exec(ua))) so = `Mac · macOS ${m[1]}.${m[2]}`;
  else if (/CrOS/u.test(ua)) so = "Chromebook";
  else if (/Linux/u.test(ua)) so = "Linux";

  let nav = "Navegador";
  let dentroDe = null;
  if (/Instagram/u.test(ua)) { nav = "Navegador de Instagram"; dentroDe = "Instagram"; }
  else if (/BytedanceWebview|musical_ly|TikTok|trill/u.test(ua)) { nav = "Navegador de TikTok"; dentroDe = "TikTok"; }
  else if (/FBAN|FBAV|FB_IAB/u.test(ua)) { nav = "Navegador de Facebook"; dentroDe = "Facebook"; }
  else if (/WhatsApp/u.test(ua)) { nav = "Navegador de WhatsApp"; dentroDe = "WhatsApp"; }
  else if ((m = /Edg\/(\d+)/u.exec(ua))) nav = `Edge ${m[1]}`;
  else if ((m = /SamsungBrowser\/(\d+)/u.exec(ua))) nav = `Samsung Internet ${m[1]}`;
  else if ((m = /OPR\/(\d+)/u.exec(ua))) nav = `Opera ${m[1]}`;
  else if ((m = /Firefox\/(\d+)|FxiOS\/(\d+)/u.exec(ua))) nav = `Firefox ${m[1] || m[2]}`;
  else if ((m = /CriOS\/(\d+)|Chrome\/(\d+)/u.exec(ua))) nav = `Chrome ${m[1] || m[2]}`;
  else if ((m = /Version\/(\d+(?:\.\d+)?).*Safari/u.exec(ua))) nav = `Safari ${m[1]}`;
  return { so, nav, dentroDe };
}

function tarjetaHuella(icono, titulo, valor, nota) {
  return el("div", { class: "h-card" },
    el("span", { class: "h-ico", text: icono, "aria-hidden": "true" }),
    el("p", { class: "h-tit", text: titulo }),
    el("p", { class: "h-val", text: valor || "—" }),
    nota ? el("p", { class: "h-nota", text: nota }) : null);
}

function gpu() {
  try {
    const gl = document.createElement("canvas").getContext("webgl");
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    const r = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null;
    return r ? String(r).replace(/ANGLE \(|\)$/gu, "").replace(/\s*\(0x[0-9a-f]+\)/giu, "").slice(0, 48) : null;
  } catch {
    return null;
  }
}

async function verHuella() {
  const boton = $("#btnHuella");
  boton.disabled = true;
  boton.textContent = "Mirando… 👀";
  let red = {};
  try {
    const r = await fetch("/api/yo", { headers: { Accept: "application/json" } });
    if (r.ok) red = await r.json();
  } catch {
    // Se muestra lo que sí se sabe desde el navegador.
  }
  const { so, nav, dentroDe } = dispositivo(navigator.userAgent);
  const zonaNav = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const lugar = [red.ciudad, red.region].filter(Boolean).join(", ");
  let bateria = null;
  try {
    if (navigator.getBattery) {
      const b = await navigator.getBattery();
      bateria = `${Math.round(b.level * 100)}%${b.charging ? " · cargando ⚡" : ""}`;
    }
  } catch {
    // No todos los navegadores la dan.
  }
  const tarjetas = [
    tarjetaHuella("📍", "Tu IP", red.ip, "Es como la dirección de tu casa en internet."),
    tarjetaHuella(BANDERAS(red.pais), "Desde dónde te conectas", lugar ? `${lugar}${red.pais ? ` (${red.pais})` : ""}` : red.pais, "Aproximado, según tu IP."),
    tarjetaHuella("📡", "Tu compañía de internet", red.compania, red.asn ? `Red AS${red.asn}` : null),
    tarjetaHuella("📱", "Tu dispositivo", so),
    tarjetaHuella("🧭", "Tu navegador", nav),
    tarjetaHuella("🖥️", "Tu pantalla", `${screen.width} × ${screen.height} · ${devicePixelRatio}x`),
    tarjetaHuella("🗣️", "Tu idioma", (navigator.languages || [navigator.language]).slice(0, 3).join(", ")),
    tarjetaHuella("🕒", "Tu zona horaria", zonaNav),
    navigator.hardwareConcurrency ? tarjetaHuella("🧠", "Núcleos del procesador", String(navigator.hardwareConcurrency)) : null,
    navigator.deviceMemory ? tarjetaHuella("💾", "Memoria (aprox.)", `${navigator.deviceMemory} GB`) : null,
    gpu() ? tarjetaHuella("🎮", "Tu tarjeta de video", gpu()) : null,
    bateria ? tarjetaHuella("🔋", "Tu batería", bateria) : null,
    tarjetaHuella("🌓", "Modo de pantalla", matchMedia("(prefers-color-scheme: dark)").matches ? "Oscuro" : "Claro"),
    tarjetaHuella("🔐", "Conexión", red.tls ? `${red.tls} · ${red.http || ""}`.trim() : "Segura (HTTPS)"),
  ].filter(Boolean);
  tarjetas.forEach((t, i) => { t.style.animationDelay = `${i * 70}ms`; });
  $("#huellaGrid").replaceChildren(...tarjetas);

  const alerta = $("#huellaAlerta");
  const avisos = [];
  if (dentroDe) avisos.push(`Estás viendo esto dentro de ${dentroDe}. Los navegadores dentro de apps pueden ver lo que haces en las páginas que abres. Para cosas delicadas, ábrelo en Safari o Chrome.`);
  if (red.zona && zonaNav && red.zona !== zonaNav) avisos.push(`Tu celular dice ${zonaNav} pero tu IP sale de ${red.zona}: ¿usas VPN? 🕵️ Bien hecho.`);
  alerta.hidden = !avisos.length;
  alerta.replaceChildren(...avisos.map((a) => el("p", { text: a })));
  $("#huellaRes").hidden = false;
  boton.textContent = "🔄 Ver otra vez";
  boton.disabled = false;
  $("#huellaRes").scrollIntoView({ behavior: suave(), block: "start" });
}

// ---------- Compartir el sitio ----------
async function compartirSitio(soloCopiar = false) {
  const url = "https://jsemanper.win/herramientas";
  const texto = "¿Te pueden hackear? Revisa tu página, tus links y tu contraseña gratis aquí 🛡️";
  try {
    if (!soloCopiar && navigator.share) { await navigator.share({ title: "jsemanper", text: texto, url }); return; }
    await copiar(`${texto} ${url}`, "Link copiado 📋");
  } catch (e) {
    if (e?.name !== "AbortError") avisar("No se pudo compartir");
  }
}

// ---------- Terminal secreta ----------
const consola = (() => {
  const caja = $("#consola");
  const salida = $("#consolaSalida");
  const entrada = $("#consolaInput");
  const historial = [];
  let pos = 0;

  const escribir = (texto, clase = "") => {
    salida.append(el("div", { class: clase, text: texto }));
    salida.scrollTop = salida.scrollHeight;
  };
  const irA = (fn) => setTimeout(() => { cerrar(); fn(); }, 400);

  const COMANDOS = {
    ayuda: () => escribir([
      "comandos:",
      "  escanear <sitio>  revisa la seguridad de una página",
      "  link <url>        ¿es estafa?",
      "  pass [largo]      genera una contraseña",
      "  ip                lo que saben de ti",
      "  matrix            ya sabes 🐇",
      "  glitch            ...",
      "  limpiar           borra la pantalla",
      "  salir             cierra la terminal",
    ].join("\n")),
    quien: () => escribir("jsemanper: herramientas gratis de ciberseguridad.\nesta página corre en Cloudflare y saca A+ 😎"),
    escanear: (args) => {
      if (!args) { escribir("uso: escanear mitienda.com", "mal"); return; }
      escribir(`abriendo el checador para ${args}…`, "ok");
      irA(() => revisar(args));
    },
    link: (args) => {
      if (!args) { escribir("uso: link bit.ly/xyz", "mal"); return; }
      escribir("analizando el link…", "ok");
      irA(() => { $("#textoLink").value = args; revisarLinks(args); });
    },
    pass: (args) => {
      const n = Math.min(64, Math.max(8, Number(args) || 20));
      $("#largo").value = String(n);
      escribir(generarClave().texto, "ok");
    },
    ip: () => { escribir("mirando…", "ok"); irA(verHuella); },
    matrix: () => escribir(fondo.alternarMatrix() ? "despierta, Neo… 🐇 (escribe matrix otra vez para salir)" : "de vuelta a la realidad.", "ok"),
    glitch: () => { glitch(); escribir("⚡", "ok"); },
    limpiar: () => salida.replaceChildren(),
    clear: () => salida.replaceChildren(),
    salir: () => cerrar(),
    exit: () => cerrar(),
    fecha: () => escribir(new Date().toLocaleString("es-MX", { dateStyle: "full", timeStyle: "short" })),
    sudo: () => escribir("buen intento 😏 este incidente será reportado.", "mal"),
    rm: () => escribir("jaja no.", "mal"),
    hack: () => escribir("aquí solo se defiende, no se ataca 🛡️", "mal"),
  };

  function ejecutar(texto) {
    const t = texto.trim();
    if (!t) return;
    historial.push(t);
    pos = historial.length;
    escribir(`$ ${t}`, "cmd");
    const [cmd, ...resto] = t.split(/\s+/);
    const fn = COMANDOS[cmd.toLowerCase()];
    if (fn) fn(resto.join(" "));
    else escribir(`${cmd}: comando no encontrado. escribe "ayuda".`, "mal");
  }
  function abrir() {
    if (!caja.hidden) return;
    caja.hidden = false;
    if (!salida.childElementCount) {
      escribir("jsemanper OS v2.0 — bienvenido 👾", "ok");
      escribir('escribe "ayuda" para ver los comandos.');
    }
    setTimeout(() => entrada.focus(), 50);
  }
  function cerrar() { caja.hidden = true; }

  $("#consolaForm").addEventListener("submit", (e) => { e.preventDefault(); ejecutar(entrada.value); entrada.value = ""; });
  entrada.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp" && pos > 0) { pos -= 1; entrada.value = historial[pos]; e.preventDefault(); }
    if (e.key === "ArrowDown") { pos = Math.min(historial.length, pos + 1); entrada.value = historial[pos] || ""; e.preventDefault(); }
  });
  $("#cerrarConsola").addEventListener("click", cerrar);
  caja.addEventListener("click", (e) => { if (e.target === caja) cerrar(); });
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") cerrar();
    const enCampo = ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName);
    if (!enCampo && (e.key === "`" || e.key === "~")) { e.preventDefault(); abrir(); }
  });
  return { abrir };
})();

// ---------- Arranque ----------
function iniciar() {
  revolver($("#nombre"), "JSEMANPER", 1200).then(() => { glitch(); roles(); });
  if (!quieto) setInterval(() => { if (!document.hidden && Math.random() > 0.4) glitch(); }, 6000);

  let toques = [];
  $("#marca").addEventListener("click", () => {
    const ahora = Date.now();
    toques = [...toques.filter((t) => ahora - t < 2500), ahora];
    glitch();
    if (toques.length >= 5) { toques = []; consola.abrir(); }
  });
  $("#abrirConsola").addEventListener("click", consola.abrir);
  cargarTotal();

  const obsRevela = new IntersectionObserver((entradas) => {
    for (const e of entradas) if (e.isIntersecting) { e.target.classList.add("visto"); obsRevela.unobserve(e.target); }
  }, { threshold: 0.15 });
  $$(".revela").forEach((n) => obsRevela.observe(n));

  $$(".herramienta, .panel").forEach((t) => t.addEventListener("pointermove", (e) => {
    const r = t.getBoundingClientRect();
    t.style.setProperty("--mx", `${e.clientX - r.left}px`);
    t.style.setProperty("--my", `${e.clientY - r.top}px`);
  }));

  // Checador
  $("#formChecador").addEventListener("submit", (e) => { e.preventDefault(); revisar($("#sitio").value); });
  $$("[data-ejemplo]").forEach((b) => b.addEventListener("click", () => revisar(b.dataset.ejemplo)));
  $("#btnCompartir").addEventListener("click", compartir);
  $("#btnOtra").addEventListener("click", () => {
    $("#sitio").value = "";
    $("#formChecador").scrollIntoView({ behavior: suave(), block: "center" });
    setTimeout(() => $("#sitio").focus({ preventScroll: true }), 300);
  });

  // Links
  $("#formLink").addEventListener("submit", (e) => { e.preventDefault(); revisarLinks($("#textoLink").value); });
  $("#textoLink").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); revisarLinks($("#textoLink").value); }
  });
  $$("[data-link]").forEach((b) => b.addEventListener("click", () => { $("#textoLink").value = b.dataset.link; revisarLinks(b.dataset.link); }));

  // Contraseñas
  $$(".segmento button").forEach((b) => b.addEventListener("click", () => {
    modoPass = b.dataset.modo;
    $$(".segmento button").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    $("#ajustesClave").hidden = modoPass !== "clave";
    $("#ajustesFrase").hidden = modoPass !== "frase";
    nuevoPass();
  }));
  $("#largo").addEventListener("input", () => { $("#largoTxt").textContent = $("#largo").value; nuevoPass(); });
  $("#palabras").addEventListener("input", () => { $("#palabrasTxt").textContent = $("#palabras").value; nuevoPass(); });
  $$("#ajustesClave input[type=checkbox]").forEach((c) => c.addEventListener("change", nuevoPass));
  $("#btnOtraPass").addEventListener("click", nuevoPass);
  $("#btnCopiarPass").addEventListener("click", () => copiar($("#passSalida").textContent, "Contraseña copiada 🔑"));
  $("#miPass").addEventListener("input", revisarMiPass);
  $("#verPass").addEventListener("click", () => {
    const i = $("#miPass");
    i.type = i.type === "password" ? "text" : "password";
  });
  $("#btnFiltrada").addEventListener("click", revisarFiltrada);
  nuevoPass();

  // Huella
  $("#btnHuella").addEventListener("click", verHuella);

  // Compartir
  $("#btnCompartirSitio").addEventListener("click", () => compartirSitio());
  $("#btnCopiarSitio").addEventListener("click", () => compartirSitio(true));

  const sitio = new URLSearchParams(location.search).get("sitio");
  if (sitio) setTimeout(() => revisar(sitio), 700);
}

if (typeof document !== "undefined" && document.getElementById("main")) iniciar();
