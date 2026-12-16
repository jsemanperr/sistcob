/* Portada: las seis escenas 3D en blanco y negro, sin datos ni textos. Cambian cada 12 s. */
(() => {
  "use strict";
  const E = window.ESCENAS3D;
  const cv = document.getElementById("lienzo");
  if (!E || !cv || !cv.getContext) return;
  const ctx = cv.getContext("2d");
  const PAL = { bg: [0, 0, 0], ink: [236, 236, 236], dim: [110, 110, 110], acc: [255, 255, 255], acc2: [168, 168, 168] };
  const F = E.fabricas;
  const escenas = [F.orbital, F.graph, F.flow, F.city, F.radar, F.swarm].map((f) => f({ texto: false }));
  const quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const DUR = 12;
  let cur = 0, t = 0, enEscena = 0, W = 0, H = 0, ultimo = performance.now();

  function ajustar() {
    const d = Math.min(2, window.devicePixelRatio || 1);
    W = Math.max(1, innerWidth); H = Math.max(1, innerHeight);
    cv.width = Math.round(W * d); cv.height = Math.round(H * d);
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  function iniciar(i) {
    cur = (i + escenas.length) % escenas.length;
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
    escenas[cur].init(W, H, E.rng(1337 + cur * 97));
    for (let k = 0; k < 50; k++) { t += 1 / 60; escenas[cur].draw(ctx, W, H, t, 1 / 60, PAL); }
    enEscena = 0;
  }
  function siguiente() {
    cv.classList.add("cambio");
    setTimeout(() => { iniciar(cur + 1); cv.classList.remove("cambio"); }, 350);
  }
  function cuadro(ahora) {
    const dt = Math.min(0.05, Math.max(0, (ahora - ultimo) / 1000)); ultimo = ahora;
    if (!document.hidden) {
      t += dt; enEscena += dt;
      escenas[cur].draw(ctx, W, H, t, dt, PAL);
      if (enEscena > DUR) { enEscena = -1e9; siguiente(); }
    }
    requestAnimationFrame(cuadro);
  }

  ajustar();
  iniciar(Math.floor(Math.random() * escenas.length));
  cv.classList.add("listo");
  let espera;
  addEventListener("resize", () => {
    clearTimeout(espera);
    espera = setTimeout(() => { ajustar(); iniciar(cur); if (quieto) escenas[cur].draw(ctx, W, H, t, 0, PAL); }, 150);
  });
  if (quieto) return; // sin animación: se queda el primer cuadro
  cv.addEventListener("click", siguiente);
  requestAnimationFrame(cuadro);
})();
