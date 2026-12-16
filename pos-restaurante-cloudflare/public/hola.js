// Un letrero de neón que dice hola, una noche con lluvia.
const quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;
const letrero = document.getElementById("letrero");
const falla = document.getElementById("falla");
const marco = document.getElementById("marco");
const tubos = [...letrero.querySelectorAll(".tubo")];
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const azar = (a, b) => a + Math.random() * (b - a);
let ocupado = false;

// ---------- Neón ----------
async function parpadeo(nodo, pasos) {
  for (const ms of pasos) {
    nodo.classList.toggle("off");
    await esperar(ms);
  }
  nodo.classList.remove("off");
}

async function prender() {
  tubos.forEach((t) => t.classList.add("off"));
  await esperar(350);
  parpadeo(marco, [60, 120, 50, 260, 40]);
  for (const l of tubos.filter((t) => t !== marco)) {
    await esperar(azar(140, 300));
    parpadeo(l, [50, 80, 40, 120]);
  }
  await esperar(500);
}

async function fallar() {
  if (!document.hidden && !ocupado) {
    if (Math.random() > 0.8) await parpadeo(marco, [40, 70]);
    else await parpadeo(falla, [60, 90, 40, 700, 80, 50]);
  }
  setTimeout(fallar, azar(4000, 11000));
}

letrero.addEventListener("click", async () => {
  if (ocupado) return;
  ocupado = true;
  if (!document.body.classList.contains("apagado")) {
    document.body.classList.add("apagado");
  } else {
    document.body.classList.remove("apagado");
    if (!quieto) await prender();
  }
  ocupado = false;
});

// ---------- Piso: la línea donde termina la pared queda bajo el letrero ----------
let piso = 0;
function acomodar() {
  const r = letrero.getBoundingClientRect();
  piso = r.bottom - r.height * 0.05;
  document.body.style.setProperty("--piso", `${Math.round(piso)}px`);
  document.body.style.setProperty("--centro", `${Math.round(r.top + r.height / 2)}px`);
}

// ---------- Lluvia ----------
const lienzo = document.getElementById("lluvia");
const ctx = lienzo.getContext("2d");
let W = 0;
let H = 0;
let gotas = [];
const salpicas = [];

function medir() {
  const ppp = Math.min(devicePixelRatio || 1, 2);
  W = innerWidth;
  H = innerHeight;
  lienzo.width = W * ppp;
  lienzo.height = H * ppp;
  ctx.setTransform(ppp, 0, 0, ppp, 0, 0);
  gotas = Array.from({ length: Math.round(W / 9) }, () => nueva(true));
  acomodar();
}

function nueva(enCualquierLado = false) {
  const z = Math.random(); // lejos (0) a cerca (1)
  return { x: azar(-40, W + 40), y: enCualquierLado ? azar(-H, H) : azar(-120, -10), z, v: 7 + z * 11, l: 8 + z * 18, fin: piso + azar(0, H - piso) };
}

function cuadro() {
  ctx.clearRect(0, 0, W, H);
  const prendido = !document.body.classList.contains("apagado");
  const r = letrero.getBoundingClientRect();
  ctx.lineCap = "round";
  for (const g of gotas) {
    // Cerca del letrero las gotas agarran el color rosa
    const cerca = prendido && g.x > r.left - 40 && g.x < r.right + 40 && g.y > r.top - 60 && g.y < r.bottom + 40;
    ctx.strokeStyle = cerca ? `rgba(255, 140, 200, ${0.25 + g.z * 0.35})` : `rgba(200, 210, 230, ${0.06 + g.z * 0.12})`;
    ctx.lineWidth = 0.6 + g.z * 0.8;
    ctx.beginPath();
    ctx.moveTo(g.x, g.y);
    ctx.lineTo(g.x - 1.5, g.y + g.l);
    ctx.stroke();
    g.y += g.v;
    g.x -= 0.5;
    if (g.y > g.fin) {
      if (g.z > 0.45 && salpicas.length < 60) salpicas.push({ x: g.x, y: g.fin, t: 0, z: g.z });
      Object.assign(g, nueva());
    }
  }
  for (let i = salpicas.length - 1; i >= 0; i -= 1) {
    const s = salpicas[i];
    s.t += 1;
    const a = 1 - s.t / 18;
    if (a <= 0) { salpicas.splice(i, 1); continue; }
    ctx.strokeStyle = prendido ? `rgba(255, 120, 190, ${a * 0.35})` : `rgba(200, 210, 230, ${a * 0.2})`;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.ellipse(s.x, s.y, s.t * 0.9 * (0.5 + s.z), s.t * 0.22 * (0.5 + s.z), 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  requestAnimationFrame(cuadro);
}

addEventListener("resize", medir);
medir();
if (!quieto) {
  requestAnimationFrame(cuadro);
  ocupado = true;
  prender().then(() => { ocupado = false; setTimeout(fallar, 3000); });
}
