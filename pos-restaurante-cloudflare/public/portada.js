// Portada de jsemanper.win: fondo animado, checador de seguridad,
// pedidos en vivo de la demo del restaurante y una terminal secreta.

const $ = (s, raiz = document) => raiz.querySelector(s);
const $$ = (s, raiz = document) => [...raiz.querySelectorAll(s)];
const quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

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

// ---------- Fondo: red de puntos que sigue tu dedo ----------
const fondo = (() => {
  const lienzo = $("#red");
  const ctx = lienzo.getContext("2d");
  const dedo = { x: -9999, y: -9999 };
  const COLORES = [[34, 211, 238], [168, 85, 247], [244, 114, 182]];
  let puntos = [];
  let ancho = 0;
  let alto = 0;
  let ppp = 1;
  let modo = "red";
  let gotas = [];
  let corriendo = false;

  function medir() {
    ppp = Math.min(devicePixelRatio || 1, 2);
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
      if (d < 180 && d > 1) {
        p.vx += (dx / d) * 0.012;
        p.vy += (dy / d) * 0.012;
      }
      p.vx *= 0.992;
      p.vy *= 0.992;
      const vel = Math.hypot(p.vx, p.vy);
      if (vel < 0.12) { p.vx += (Math.random() - 0.5) * 0.04; p.vy += (Math.random() - 0.5) * 0.04; }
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

// ---------- Nombre que se arma solo + roles ----------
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
  const lista = ["puntos de venta", "bots de Telegram con IA", "páginas blindadas", "tiendas en línea", "sistemas que se defienden solos", "cosas que sí funcionan"];
  if (quieto) return;
  let i = 0;
  for (;;) {
    await esperar(2300);
    const actual = lista[i % lista.length];
    for (let k = actual.length; k >= 0; k -= 1) { nodo.textContent = actual.slice(0, k); await esperar(22); }
    i += 1;
    const siguiente = lista[i % lista.length];
    for (let k = 1; k <= siguiente.length; k += 1) { nodo.textContent = siguiente.slice(0, k); await esperar(48); }
  }
}

// ---------- Números que cuentan ----------
function contar(nodo, hasta) {
  const fin = Number(hasta) || 0;
  if (quieto || fin === 0) { nodo.textContent = fin.toLocaleString("es-MX"); return; }
  const inicio = performance.now();
  const dur = 1400;
  function paso(t) {
    const a = Math.min(1, (t - inicio) / dur);
    nodo.textContent = Math.round(fin * (1 - (1 - a) ** 3)).toLocaleString("es-MX");
    if (a < 1) requestAnimationFrame(paso);
  }
  requestAnimationFrame(paso);
}

// ---------- Checador ----------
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
  $("#terminal").scrollIntoView({ behavior: quieto ? "auto" : "smooth", block: "center" });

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
    history.replaceState(null, "", `/?sitio=${encodeURIComponent(dominio)}#checador`);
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
    if (r.consejo) {
      li.append(el("details", {}, el("summary", { text: "Cómo arreglarlo" }), el("p", { text: r.consejo })));
    }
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
  caja.scrollIntoView({ behavior: quieto ? "auto" : "smooth", block: "start" });
  if (["A+", "A"].includes(d.calificacion)) confeti();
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

async function compartir() {
  if (!ultimo) return;
  const url = `https://jsemanper.win/?sitio=${encodeURIComponent(ultimo.dominio)}`;
  const texto = ["A+", "A"].includes(ultimo.calificacion)
    ? `${ultimo.dominio} sacó ${ultimo.calificacion} en seguridad 🔒😎 ¿Y tu página?`
    : `${ultimo.dominio} sacó ${ultimo.calificacion} en seguridad 😬 ¿La tuya sale mejor?`;
  try {
    if (navigator.share) {
      await navigator.share({ title: "¿Qué tan segura es tu página?", text: texto, url });
      return;
    }
    await navigator.clipboard.writeText(`${texto} ${url}`);
    avisar("Copiado 📋 pégalo donde quieras");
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
    if (!r.ok) return;
    const d = await r.json();
    total = d.total || 0;
  } catch {
    // Sin estadística no pasa nada.
  }
}

// ---------- Demo del restaurante en vivo ----------
const COMIDA = ["hamburger", "french-fries", "poultry-leg", "hot-dog", "pizza", "taco", "cup-with-straw", "bacon", "soft-ice-cream", "burrito", "doughnut", "bubble-tea", "cheese-wedge", "sandwich", "hot-pepper"];
function tiraComida() {
  const imgs = [...COMIDA, ...COMIDA].map((n) => el("img", { src: `/img/${n}.webp`, alt: "", width: 120, height: 120, loading: "lazy", decoding: "async" }));
  $("#comida").replaceChildren(...imgs);
}

let pedidosPrevios = new Set();
async function pedidos() {
  const caja = $("#pedidos");
  try {
    const r = await fetch("/api/pantalla", { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error();
    const d = await r.json();
    const prep = d.preparando.length;
    const listos = d.listos.length;
    const codigos = [...d.preparando.slice(0, 5).map((o) => [o.codigo, false]), ...d.listos.slice(0, 4).map((o) => [o.codigo, true])];
    const nuevos = codigos.filter(([c]) => !pedidosPrevios.has(c)).length;
    caja.replaceChildren(
      el("span", { text: prep || listos ? `🔥 ${prep} preparándose · 🛎️ ${listos} listos ahorita` : "Cocina tranquila ahorita… en un rato entran más pedidos." }),
      el("br"),
      ...codigos.map(([c, listo]) => el("span", { class: `cod${listo ? " listo" : ""}`, text: `#${c}` })),
    );
    if (pedidosPrevios.size && nuevos) caja.animate?.([{ transform: "scale(1.03)" }, { transform: "none" }], { duration: 400 });
    pedidosPrevios = new Set(codigos.map(([c]) => c));
  } catch {
    caja.textContent = "La demo está en /pantalla 👉";
  }
}

// ---------- Redes ----------
const ICONOS = {
  instagram: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>',
  tiktok: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16.6 2h-3.3v13.2a2.9 2.9 0 1 1-2.1-2.8V9a6.3 6.3 0 1 0 5.4 6.2V8.6a7.8 7.8 0 0 0 4.4 1.4V6.7a4.5 4.5 0 0 1-4.4-4.7z"/></svg>',
  github: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.4-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.6 2.4 1.1 3 .9.1-.7.4-1.1.6-1.4-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.6 9.6 0 0 1 5 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.9v2.8c0 .3.2.6.7.5A10 10 0 0 0 12 2z"/></svg>',
};
const REDES = {
  instagram: { nombre: "Instagram", url: (u) => `https://instagram.com/${u}` },
  tiktok: { nombre: "TikTok", url: (u) => `https://www.tiktok.com/@${u}` },
  github: { nombre: "GitHub", url: (u) => `https://github.com/${u}` },
};
const redesActivas = [];
function redes() {
  const caja = $("#redes");
  for (const [clave, red] of Object.entries(REDES)) {
    const usuario = (caja.dataset[clave] || "").replace(/^@/, "").trim();
    if (!/^[\w.-]{1,40}$/.test(usuario)) continue;
    redesActivas.push(`${red.nombre}: @${usuario}  ${red.url(usuario)}`);
    const a = el("a", { class: `red-btn ${clave}`, href: red.url(usuario), target: "_blank", rel: "noopener" });
    const plantilla = document.createElement("template");
    plantilla.innerHTML = ICONOS[clave];
    a.append(plantilla.content, el("span", { text: `${red.nombre} · @${usuario}` }));
    caja.append(a);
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

  const COMANDOS = {
    ayuda: () => escribir([
      "comandos:",
      "  quien            quién soy",
      "  proyectos        lo que he hecho",
      "  escanear <sitio> revisa la seguridad de una página",
      "  redes            dónde encontrarme",
      "  matrix           ya sabes 🐇",
      "  glitch           ...",
      "  limpiar          borra la pantalla",
      "  salir            cierra la terminal",
    ].join("\n")),
    quien: () => escribir("José · México 🇲🇽\nprogramador: puntos de venta, bots de Telegram con IA y seguridad web.\nesta página corre en Cloudflare y saca A+ 😎"),
    proyectos: () => escribir("• Punto de venta de restaurante  →  /pantalla\n• HYDRA: bot de Telegram con 101 módulos e IA (Kaori)\n• POS Pro: caja registradora con cajón animado\n• J.O.S.: mi sistema personal con escudo anti-hackers"),
    redes: () => escribir(redesActivas.length ? redesActivas.join("\n") : "pronto 👀"),
    matrix: () => escribir(fondo.alternarMatrix() ? "despierta, Neo… 🐇 (escribe matrix otra vez para salir)" : "de vuelta a la realidad.", "ok"),
    glitch: () => { glitch(); escribir("⚡", "ok"); },
    limpiar: () => salida.replaceChildren(),
    clear: () => salida.replaceChildren(),
    salir: () => cerrar(),
    exit: () => cerrar(),
    fecha: () => escribir(new Date().toLocaleString("es-MX", { dateStyle: "full", timeStyle: "short" })),
    hydra: () => escribir("Kaori: ¿Qué onda? Yo solo platico con José 😏 pero mira lo que hago en la sección de proyectos.", "ok"),
    kaori: () => COMANDOS.hydra(),
    escanear: (args) => {
      if (!args) { escribir("uso: escanear mitienda.com", "mal"); return; }
      escribir(`abriendo el checador para ${args}…`, "ok");
      setTimeout(() => { cerrar(); revisar(args); }, 400);
    },
    sudo: () => escribir("buen intento 😏 este incidente será reportado.", "mal"),
    rm: () => escribir("jaja no.", "mal"),
    hack: () => escribir("aquí solo se defiende, no se ataca 🛡️", "mal"),
  };

  function ejecutar(linea) {
    const texto = linea.trim();
    if (!texto) return;
    historial.push(texto);
    pos = historial.length;
    escribir(`$ ${texto}`, "cmd");
    const [cmd, ...resto] = texto.split(/\s+/);
    const fn = COMANDOS[cmd.toLowerCase()];
    if (fn) fn(resto.join(" "));
    else escribir(`${cmd}: comando no encontrado. escribe "ayuda".`, "mal");
  }

  function abrir() {
    if (!caja.hidden) return;
    caja.hidden = false;
    if (!salida.childElementCount) {
      escribir("jsemanper OS v1.0 — bienvenido 👾", "ok");
      escribir('escribe "ayuda" para ver los comandos.');
    }
    setTimeout(() => entrada.focus(), 50);
  }
  function cerrar() {
    caja.hidden = true;
  }

  $("#consolaForm").addEventListener("submit", (e) => {
    e.preventDefault();
    ejecutar(entrada.value);
    entrada.value = "";
  });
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
  const nombre = $("#nombre");
  revolver(nombre, "JSEMANPER", 1200).then(() => { glitch(); roles(); });
  if (!quieto) setInterval(() => { if (!document.hidden && Math.random() > 0.4) glitch(); }, 6000);

  let toques = [];
  $("#marca").addEventListener("click", () => {
    const ahora = Date.now();
    toques = [...toques.filter((t) => ahora - t < 2500), ahora];
    glitch();
    if (toques.length >= 5) { toques = []; consola.abrir(); }
  });
  $("#abrirConsola").addEventListener("click", consola.abrir);

  const numeros = $$("[data-contar]");
  const totalListo = cargarTotal();
  const obsNumeros = new IntersectionObserver((entradas) => {
    for (const e of entradas) {
      if (!e.isIntersecting) continue;
      obsNumeros.unobserve(e.target);
      if (e.target.id === "totalRevisadas") totalListo.then(() => actualizarTotal());
      else contar(e.target, e.target.dataset.contar);
    }
  }, { threshold: 0.4 });
  numeros.forEach((n) => obsNumeros.observe(n));

  const obsRevela = new IntersectionObserver((entradas) => {
    for (const e of entradas) if (e.isIntersecting) { e.target.classList.add("visto"); obsRevela.unobserve(e.target); }
  }, { threshold: 0.15 });
  $$(".revela").forEach((n) => obsRevela.observe(n));

  $$(".tarjeta").forEach((t) => t.addEventListener("pointermove", (e) => {
    const r = t.getBoundingClientRect();
    t.style.setProperty("--mx", `${e.clientX - r.left}px`);
    t.style.setProperty("--my", `${e.clientY - r.top}px`);
  }));

  $("#formChecador").addEventListener("submit", (e) => { e.preventDefault(); revisar($("#sitio").value); });
  $$("[data-ejemplo]").forEach((b) => b.addEventListener("click", () => revisar(b.dataset.ejemplo)));
  $("#btnCompartir").addEventListener("click", compartir);
  $("#btnOtra").addEventListener("click", () => {
    $("#sitio").value = "";
    $("#formChecador").scrollIntoView({ behavior: quieto ? "auto" : "smooth", block: "center" });
    setTimeout(() => $("#sitio").focus({ preventScroll: true }), 300);
  });

  tiraComida();
  let intervalo = null;
  const obsDemo = new IntersectionObserver(([e]) => {
    clearInterval(intervalo);
    if (e.isIntersecting) { pedidos(); intervalo = setInterval(pedidos, 15000); }
  });
  obsDemo.observe($("#tarjetaRestaurante"));

  redes();

  const sitio = new URLSearchParams(location.search).get("sitio");
  if (sitio) setTimeout(() => revisar(sitio), 700);
}

iniciar();
