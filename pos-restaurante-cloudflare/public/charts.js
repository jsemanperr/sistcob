// Gráficas SVG propias (sin librerías externas). Todo el texto entra con
// textContent, nunca como HTML.
import { corto, el, money } from "./common.js";

const NS = "http://www.w3.org/2000/svg";
let unico = 0;

function s(tag, attrs = {}, ...hijos) {
  const nodo = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "text") nodo.textContent = v;
    else if (k === "style") nodo.setAttribute("style", v);
    else nodo.setAttribute(k, String(v));
  }
  for (const h of hijos.flat()) if (h) nodo.append(h);
  return nodo;
}

function degradado(id, c1, c2, vertical = true) {
  return s(
    "linearGradient",
    { id, x1: 0, y1: 0, x2: vertical ? 0 : 1, y2: vertical ? 1 : 0 },
    s("stop", { offset: 0, "stop-color": c1 }),
    s("stop", { offset: 1, "stop-color": c2 }),
  );
}

const DIAS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

/** Barras de los últimos 7 días; la de hoy resaltada. */
export function barrasDias(dias, ancho0 = 560) {
  const W = Math.max(280, Math.round(ancho0));
  const H = 240;
  const P = 16;
  const B = 34;
  const max = Math.max(...dias.map((d) => Number(d.total)), 1);
  const ancho = (W - P * 2) / dias.length;
  const id = `gd${++unico}`;
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "graf graf-dias", role: "img", "aria-label": "Ventas de los últimos 7 días" },
    s("defs", {}, degradado(id, "#fb923c", "#f43f5e"), degradado(`${id}b`, "#3a4250", "#262b35")));
  for (const f of [0.5, 1]) {
    const y = H - B - f * (H - B - 26);
    svg.append(s("line", { x1: P, x2: W - P, y1: y, y2: y, class: "guia" }));
  }
  dias.forEach((d, i) => {
    const v = Number(d.total);
    const alto = Math.max((v / max) * (H - B - 26), v > 0 ? 4 : 2);
    const x = P + i * ancho + ancho * 0.18;
    const w = ancho * 0.64;
    const esHoy = i === dias.length - 1;
    const fecha = new Date(`${d.dia}T12:00:00Z`);
    const g = s("g", { class: `barra${esHoy ? " hoy" : ""}`, style: `--i:${i}` },
      s("title", { text: `${d.dia}: ${money.format(v)} · ${d.pedidos} pedidos` }),
      s("rect", { x, y: H - B - alto, width: w, height: alto, rx: 8, fill: `url(#${esHoy ? id : `${id}b`})` }),
      v > 0 ? s("text", { x: x + w / 2, y: H - B - alto - 8, "text-anchor": "middle", class: "valor", text: corto(v) }) : null,
      s("text", { x: x + w / 2, y: H - 12, "text-anchor": "middle", class: "eje", text: esHoy ? "Hoy" : DIAS[fecha.getUTCDay()] }));
    svg.append(g);
  });
  return svg;
}

/** Acumulado por hora de hoy contra ayer, con barras por hora y guía al pasar el dedo. */
export function areaHoras(filas, horaActual, ancho0 = 640) {
  const serie = (dia) => {
    const arr = Array(24).fill(0);
    for (const f of filas) if (f.dia === dia) arr[f.hora] = Number(f.total);
    return arr;
  };
  const hoy = serie("hoy");
  const ayer = serie("ayer");
  const acum = (arr, hasta = 23) => {
    let t = 0;
    return arr.slice(0, hasta + 1).map((v) => (t += v));
  };
  const a = acum(hoy, horaActual);
  const b = acum(ayer);
  const W = Math.max(280, Math.round(ancho0));
  const H = W < 480 ? 200 : 250;
  const P = W < 480 ? 8 : 48;
  const B = 28;
  const max = Math.max(...a, ...b, 1);
  const maxH = Math.max(...hoy, ...ayer, 1);
  const x = (h) => P + (h / 23) * (W - P - 12);
  const y = (v) => H - B - (v / max) * (H - B - 20);
  const linea = (arr) => arr.map((v, h) => `${h ? "L" : "M"}${x(h).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const id = `ga${++unico}`;
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "graf graf-horas", role: "img", "aria-label": "Ventas acumuladas por hora, hoy contra ayer" },
    s("defs", {}, degradado(id, "rgb(249 115 22 / 45%)", "rgb(249 115 22 / 0%)"), degradado(`${id}l`, "#facc15", "#f97316", false)));
  for (const f of [0.25, 0.5, 0.75, 1]) {
    svg.append(s("line", { x1: P, x2: W - 12, y1: y(max * f), y2: y(max * f), class: "guia" }));
    if (W < 480) svg.append(s("text", { x: P + 2, y: y(max * f) - 4, class: "eje eje-y", text: corto(max * f) }));
    else svg.append(s("text", { x: P - 6, y: y(max * f) + 4, "text-anchor": "end", class: "eje eje-y", text: corto(max * f) }));
  }
  const anchoB = ((W - P - 12) / 23) * 0.5;
  hoy.forEach((v, h) => {
    if (v <= 0) return;
    const alto = (v / maxH) * 54;
    svg.append(s("rect", { class: "barra-h", style: `--i:${h}`, x: x(h) - anchoB / 2, y: H - B - alto, width: anchoB, height: alto, rx: 3 }));
  });
  svg.append(s("path", { d: linea(b), class: "ayer" }));
  svg.append(s("path", { d: `${linea(a)} L${x(a.length - 1)},${y(0)} L${x(0)},${y(0)} Z`, fill: `url(#${id})`, class: "area" }));
  svg.append(s("path", { d: linea(a), class: "hoy", stroke: `url(#${id}l)`, pathLength: 1 }));
  const ux = x(a.length - 1);
  const uy = y(a[a.length - 1]);
  svg.append(s("circle", { cx: ux, cy: uy, r: 6, class: "pulso" }), s("circle", { cx: ux, cy: uy, r: 5, class: "punto" }));
  for (const h of W < 480 ? [0, 6, 12, 18] : [0, 3, 6, 9, 12, 15, 18, 21]) svg.append(s("text", { x: x(h), y: H - 8, "text-anchor": h ? "middle" : "start", class: "eje", text: `${h}h` }));
  const cursor = s("line", { class: "cursor", x1: 0, x2: 0, y1: 10, y2: H - B });
  const captura = s("rect", { x: P, y: 0, width: W - P - 12, height: H - B, fill: "transparent" });
  svg.append(cursor, captura);

  const tip = el("div", { class: "tip" });
  const cont = el("div", { class: "graf-cont" }, svg, tip);
  const mover = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const h = Math.max(0, Math.min(23, Math.round(((px - P) / (W - P - 12)) * 23)));
    cursor.setAttribute("x1", x(h));
    cursor.setAttribute("x2", x(h));
    cursor.classList.add("ver");
    tip.replaceChildren(
      el("b", { text: `${h}:00 – ${h}:59` }),
      el("div", {}, el("i", { class: "l-hoy" }), h <= horaActual ? `Hoy ${money.format(hoy[h])} · acum. ${money.format(a[h])}` : "Hoy: aún no"),
      el("div", {}, el("i", { class: "l-ayer" }), `Ayer ${money.format(ayer[h])} · acum. ${money.format(b[h])}`),
    );
    tip.style.left = `${Math.min(Math.max((x(h) / W) * 100, 16), 82)}%`;
    tip.classList.add("ver");
  };
  svg.addEventListener("pointermove", mover);
  svg.addEventListener("pointerdown", mover);
  svg.addEventListener("pointerleave", () => {
    tip.classList.remove("ver");
    cursor.classList.remove("ver");
  });
  return cont;
}

/** Dona con leyenda. `items`: [{ etiqueta, valor, color, sub }]. */
export function dona(items, titulo = "total") {
  const total = items.reduce((t, i) => t + i.valor, 0);
  if (!(total > 0)) return el("p", { class: "state", text: "Sin datos todavía." });
  const r = 46;
  const c = 2 * Math.PI * r;
  let acum = 0;
  const svg = s("svg", { viewBox: "0 0 120 120", class: "dona", "aria-hidden": "true" }, s("circle", { cx: 60, cy: 60, r, class: "pista" }));
  items.forEach((it, i) => {
    const largo = (it.valor / total) * c;
    svg.append(s("circle", {
      cx: 60, cy: 60, r, class: "arco", stroke: it.color, style: `--i:${i};--largo:${largo.toFixed(2)};--c:${c.toFixed(2)}`,
      "stroke-dasharray": `${Math.max(largo - 1.5, 0.1).toFixed(2)} ${c.toFixed(2)}`, "stroke-dashoffset": (-acum).toFixed(2),
    }));
    acum += largo;
  });
  const centro = el("div", { class: "dona-centro" }, el("b", { text: corto(total) }), el("span", { text: titulo }));
  const leyenda = el("ul", { class: "leyenda" }, items.map((it) =>
    el("li", {}, el("i", { style: `background:${it.color}` }),
      el("span", {}, it.etiqueta, it.sub ? el("small", { text: it.sub }) : null),
      el("b", { text: `${Math.round((it.valor / total) * 100)}%` }))));
  return el("div", { class: "dona-cont" }, el("div", { class: "dona-fig" }, svg, centro), leyenda);
}

/** Barras horizontales (HTML) con ícono. `items`: [{ icono, etiqueta, valor, texto, sub }]. */
export function barrasH(items) {
  if (!items.length) return el("p", { class: "state", text: "Sin ventas todavía." });
  const max = Math.max(...items.map((i) => i.valor), 1);
  const medallas = ["🥇", "🥈", "🥉"];
  return el("ol", { class: "ranking" }, items.map((it, i) =>
    el("li", { style: `--i:${i}` },
      el("span", { class: "rank-pos", text: medallas[i] || String(i + 1) }),
      it.imagen ? el("span", { class: "rank-ico" }, it.imagen) : el("span", { class: "rank-ico", text: it.icono || "" }),
      el("div", { class: "rank-info" },
        el("div", { class: "rank-top" }, el("span", { class: "rank-nombre", text: it.etiqueta }), el("b", { class: "num", text: it.texto })),
        el("div", { class: "rank-barra" }, el("i", { style: `--p:${((it.valor / max) * 100).toFixed(1)}%` })),
        it.sub ? el("small", { class: "faint", text: it.sub }) : null))));
}

/** Mini gráfica de línea para tarjetas. */
export function chispa(valores, color = "#f97316") {
  const W = 120;
  const H = 34;
  const max = Math.max(...valores, 1);
  const pts = valores.map((v, i) => [(i / Math.max(valores.length - 1, 1)) * W, H - 3 - (v / max) * (H - 8)]);
  const d = pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`).join(" ");
  const id = `gc${++unico}`;
  return s("svg", { viewBox: `0 0 ${W} ${H}`, class: "chispa", preserveAspectRatio: "none", "aria-hidden": "true" },
    s("defs", {}, degradado(id, color, "transparent")),
    s("path", { d: `${d} L${W},${H} L0,${H} Z`, fill: `url(#${id})`, opacity: 0.35 }),
    s("path", { d, fill: "none", stroke: color, "stroke-width": 2, "stroke-linejoin": "round", "vector-effect": "non-scaling-stroke", pathLength: 1, class: "chispa-linea" }));
}
