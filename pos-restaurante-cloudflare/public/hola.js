// jsemanper.win: un hola en una ciudad de neón.
const quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = (s) => document.querySelector(s);
const azar = (a, b) => a + Math.random() * (b - a);

// ---------- Ciudad ----------
const lienzo = $("#ciudad");
const ctx = lienzo.getContext("2d");
let W = 0;
let H = 0;
let horizonte = 0;
let capas = [];
let luces = [];
let gotas = [];
let t0 = performance.now();
const mira = { x: 0, y: 0, ax: 0, ay: 0 };
const NEON = ["#ff2bd6", "#00f0ff", "#ffe14d", "#8b5cff"];

function edificios(alto, base, colorCuerpo, ventanas, letreros) {
  const c = document.createElement("canvas");
  const extra = 80;
  c.width = W + extra * 2;
  c.height = alto;
  const g = c.getContext("2d");
  let x = 0;
  const propias = [];
  while (x < c.width) {
    const ancho = azar(base * 0.6, base * 1.5);
    const h = azar(alto * 0.35, alto);
    const y = alto - h;
    g.fillStyle = colorCuerpo;
    g.fillRect(x, y, ancho, h);
    if (Math.random() > 0.6) g.fillRect(x + ancho * 0.4, y - azar(8, 30), 2, azar(8, 30)); // antena
    if (ventanas) {
      for (let wy = y + 8; wy < alto - 6; wy += 7) {
        for (let wx = x + 5; wx < x + ancho - 5; wx += 6) {
          if (Math.random() > 0.78) {
            const col = Math.random() > 0.85 ? NEON[Math.floor(Math.random() * 3)] : "rgba(255, 220, 160, 0.55)";
            g.fillStyle = col;
            g.globalAlpha = azar(0.35, 0.9);
            g.fillRect(wx, wy, 2.4, 3);
            g.globalAlpha = 1;
            if (Math.random() > 0.985) propias.push({ x: wx - extra, y: wy, col });
          }
        }
      }
    }
    if (letreros && Math.random() > 0.55 && h > alto * 0.5) {
      const col = NEON[Math.floor(Math.random() * NEON.length)];
      const lx = x + azar(4, ancho - 10);
      const ly = y + azar(10, h * 0.4);
      const lh = azar(26, 70);
      g.shadowColor = col;
      g.shadowBlur = 14;
      g.fillStyle = col;
      g.fillRect(lx, ly, 4, lh);
      g.shadowBlur = 0;
    }
    x += ancho + azar(0, 6);
  }
  return { c, extra, propias };
}

function medir() {
  const ppp = Math.min(devicePixelRatio || 1, 2);
  W = innerWidth;
  H = innerHeight;
  lienzo.width = W * ppp;
  lienzo.height = H * ppp;
  ctx.setTransform(ppp, 0, 0, ppp, 0, 0);
  horizonte = H * 0.66;
  const escala = Math.max(0.7, Math.min(1.3, W / 900));
  const lejos = edificios(H * 0.36, 46 * escala, "#1a0b33", false, false);
  const medio = edificios(H * 0.3, 60 * escala, "#120624", true, false);
  const cerca = edificios(H * 0.22, 80 * escala, "#08020f", true, true);
  capas = [
    { ...lejos, prof: 0.2 },
    { ...medio, prof: 0.5 },
    { ...cerca, prof: 1 },
  ];
  luces = [...medio.propias.map((l) => ({ ...l, capa: 1 })), ...cerca.propias.map((l) => ({ ...l, capa: 2 }))];
  gotas = Array.from({ length: Math.round(W / 6) }, () => ({ x: azar(0, W), y: azar(-H, H), v: azar(9, 18), l: azar(10, 26) }));
}

function cielo() {
  const g = ctx.createLinearGradient(0, 0, 0, horizonte);
  g.addColorStop(0, "#07020f");
  g.addColorStop(0.55, "#1b0738");
  g.addColorStop(0.88, "#4a0b5c");
  g.addColorStop(1, "#ff2bd6");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, horizonte);
  // Luna de neón
  const lx = W * 0.78 + mira.ax * 6;
  const ly = H * 0.2 + mira.ay * 4;
  const r = Math.min(W, H) * 0.09;
  const halo = ctx.createRadialGradient(lx, ly, r * 0.6, lx, ly, r * 3);
  halo.addColorStop(0, "rgba(0, 240, 255, 0.25)");
  halo.addColorStop(1, "rgba(0, 240, 255, 0)");
  ctx.fillStyle = halo;
  ctx.beginPath(); ctx.arc(lx, ly, r * 3, 0, Math.PI * 2); ctx.fill();
  ctx.save();
  ctx.beginPath(); ctx.arc(lx, ly, r, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = "#c9fbff";
  ctx.fillRect(lx - r, ly - r, r * 2, r * 2);
  ctx.fillStyle = "#1b0738";
  for (let i = 0; i < 5; i += 1) ctx.fillRect(lx - r, ly + r * (0.1 + i * 0.18), r * 2, r * 0.05 + i * 1.2);
  ctx.restore();
}

function piso(t) {
  const g = ctx.createLinearGradient(0, horizonte, 0, H);
  g.addColorStop(0, "#2a0640");
  g.addColorStop(1, "#05010b");
  ctx.fillStyle = g;
  ctx.fillRect(0, horizonte, W, H - horizonte);
  ctx.save();
  ctx.strokeStyle = "rgba(255, 43, 214, 0.75)";
  ctx.shadowColor = "#ff2bd6";
  ctx.shadowBlur = 8;
  ctx.lineWidth = 1.2;
  const centro = W / 2 + mira.ax * 30;
  for (let i = -24; i <= 24; i += 1) {
    ctx.beginPath();
    ctx.moveTo(centro + i * 14, horizonte);
    ctx.lineTo(W / 2 + i * W * 0.16, H);
    ctx.stroke();
  }
  const avance = quieto ? 0 : (t / 900) % 1;
  for (let i = 0; i < 14; i += 1) {
    const p = (i + avance) / 14;
    const y = horizonte + (H - horizonte) * p * p;
    ctx.globalAlpha = Math.min(1, p * 2.2);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  ctx.restore();
}

function ciudad(t) {
  capas.forEach((capa, i) => {
    const dx = -capa.extra + mira.ax * 40 * capa.prof;
    const y = horizonte - capa.c.height + i * 2;
    ctx.drawImage(capa.c, dx, y);
    if (i === 0) {
      // Bruma entre capas
      const b = ctx.createLinearGradient(0, horizonte - H * 0.25, 0, horizonte);
      b.addColorStop(0, "rgba(255, 43, 214, 0)");
      b.addColorStop(1, "rgba(255, 43, 214, 0.18)");
      ctx.fillStyle = b;
      ctx.fillRect(0, horizonte - H * 0.25, W, H * 0.25);
    }
  });
  // Luces que parpadean
  for (const [k, l] of luces.entries()) {
    const capa = capas[l.capa];
    const on = quieto || Math.sin(t / 300 + k * 7.3) > -0.2;
    if (!on) {
      ctx.fillStyle = "#08020f";
      ctx.fillRect(l.x + mira.ax * 40 * capa.prof, horizonte - capa.c.height + l.capa * 2 + l.y, 2.4, 3);
    }
  }
  // Reflejo del horizonte
  ctx.fillStyle = "rgba(255, 43, 214, 0.9)";
  ctx.shadowColor = "#ff2bd6";
  ctx.shadowBlur = 18;
  ctx.fillRect(0, horizonte - 1, W, 2);
  ctx.shadowBlur = 0;
}

function lluvia() {
  ctx.strokeStyle = "rgba(0, 240, 255, 0.28)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const g of gotas) {
    ctx.moveTo(g.x, g.y);
    ctx.lineTo(g.x - 2, g.y + g.l);
    if (!quieto) {
      g.y += g.v;
      g.x -= 0.6;
      if (g.y > H) { g.y = azar(-60, -10); g.x = azar(0, W + 40); }
    }
  }
  ctx.stroke();
}

function cuadro(t) {
  mira.ax += (mira.x - mira.ax) * 0.05;
  mira.ay += (mira.y - mira.ay) * 0.05;
  cielo();
  ciudad(t - t0);
  piso(t - t0);
  lluvia();
  if (!quieto) requestAnimationFrame(cuadro);
}

medir();
requestAnimationFrame(cuadro);
addEventListener("resize", () => { medir(); if (quieto) requestAnimationFrame(cuadro); });
addEventListener("pointermove", (e) => { mira.x = e.clientX / W - 0.5; mira.y = e.clientY / H - 0.5; }, { passive: true });
addEventListener("deviceorientation", (e) => {
  if (e.gamma == null) return;
  mira.x = Math.max(-0.5, Math.min(0.5, e.gamma / 60));
  mira.y = Math.max(-0.5, Math.min(0.5, (e.beta - 45) / 90));
}, { passive: true });

// ---------- Hola ----------
const hola = $("#hola");
const SALUDOS = ["HOLA", "HELLO", "CIAO", "OLÁ", "SALUT", "HALLO", "ALOHA", "HEJ"];
let indice = 0;

function glitch() {
  hola.classList.remove("glitch");
  void hola.offsetWidth;
  hola.classList.add("glitch");
}

function revolver(final) {
  if (quieto) { hola.textContent = final; hola.dataset.text = final; return; }
  const glifos = "!<>-_/[]{}=+*^?#01ABCDEFGHJKLMNXZ";
  const inicio = performance.now();
  const paso = (t) => {
    const a = Math.min(1, (t - inicio) / 420);
    const fijos = Math.floor(a * final.length);
    const txt = [...final].map((c, i) => (i < fijos ? c : glifos[Math.floor(Math.random() * glifos.length)])).join("");
    hola.textContent = txt;
    hola.dataset.text = txt;
    if (a < 1) requestAnimationFrame(paso);
  };
  requestAnimationFrame(paso);
}

addEventListener("pointerdown", () => {
  indice = (indice + 1) % SALUDOS.length;
  glitch();
  revolver(SALUDOS[indice]);
});
if (!quieto) setInterval(() => { if (!document.hidden && Math.random() > 0.5) glitch(); }, 3800);

// ---------- Texto que se escribe ----------
const FRASES = ["bienvenido a jsemanper.win", "pásale, estás en tu casa", "conexión segura ✓", "hola 👋"];
const escribe = $("#escribe");
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  if (quieto) { escribe.textContent = FRASES[0]; return; }
  await esperar(500);
  for (let i = 0; ; i = (i + 1) % FRASES.length) {
    const f = [...FRASES[i]];
    for (let k = 1; k <= f.length; k += 1) { escribe.textContent = f.slice(0, k).join(""); await esperar(55); }
    await esperar(2600);
    for (let k = f.length; k >= 0; k -= 1) { escribe.textContent = f.slice(0, k).join(""); await esperar(22); }
    await esperar(300);
  }
})();

// ---------- Reloj ----------
const reloj = $("#reloj");
const hora = () => { reloj.textContent = new Date().toLocaleTimeString("es-MX", { hour12: false }); };
hora();
setInterval(hora, 1000);
