/* jsemanper.win */
(() => {
  "use strict";
  const cv = document.getElementById("lienzo");
  if (!cv || !cv.getContext) return;
  const x = cv.getContext("2d", { alpha: false });
  const quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const movil = matchMedia("(pointer: coarse)").matches;
  /* adorno navideño sobre toda la página: guirnalda de foquitos y nieve, aparte del motor 3D */
  (function navidad() {
    const g = document.createElement("div"); g.id = "guirnalda"; g.setAttribute("aria-hidden", "true");
    const col = ["#ff3b30", "#34c759", "#ffcc33", "#4aa3ff", "#ff6fd0", "#fff2c4"], nb = movil ? 15 : 27;
    for (let i = 0; i < nb; i++) { const b = document.createElement("i"); b.style.setProperty("--c", col[i % col.length]); b.style.animationDelay = (i * 0.17 % 2.3).toFixed(2) + "s"; g.appendChild(b); }
    document.body.appendChild(g);
    if (quieto) return;
    const nv = document.createElement("div"); nv.id = "nieve"; nv.setAttribute("aria-hidden", "true");
    const nf = movil ? 22 : 44;
    for (let i = 0; i < nf; i++) {
      const c = document.createElement("i"), s = (2 + Math.random() * 4).toFixed(1);
      c.style.left = (Math.random() * 100).toFixed(1) + "vw"; c.style.width = c.style.height = s + "px";
      c.style.setProperty("--d", (7 + Math.random() * 9).toFixed(1) + "s"); c.style.setProperty("--x", (Math.random() * 30 - 8).toFixed(0) + "px");
      c.style.animationDelay = (-Math.random() * 16).toFixed(1) + "s"; c.style.opacity = (0.3 + Math.random() * 0.5).toFixed(2);
      nv.appendChild(c);
    }
    document.body.appendChild(nv);
    const pie = document.createElement("div"); pie.id = "nievepie"; pie.setAttribute("aria-hidden", "true"); document.body.appendChild(pie);
    const ds = document.createElement("div"); ds.id = "destellos"; ds.setAttribute("aria-hidden", "true");
    for (let i = 0; i < (movil ? 6 : 11); i++) {
      const e = document.createElement("i"); e.textContent = "\u2726";
      e.style.left = (Math.random() * 96 + 2).toFixed(1) + "vw"; e.style.top = (Math.random() * 82 + 4).toFixed(1) + "vh";
      e.style.fontSize = (7 + Math.random() * 12).toFixed(0) + "px"; e.style.setProperty("--d", (2.4 + Math.random() * 3).toFixed(1) + "s");
      e.style.animationDelay = (-Math.random() * 5).toFixed(1) + "s"; ds.appendChild(e);
    }
    document.body.appendChild(ds);
  })();
  const N = movil ? 3400 : 7000;
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  /* generador determinista */
  let semilla = 20261217;
  const rnd = () => { semilla = (semilla * 1664525 + 1013904223) >>> 0; return semilla / 4294967296; };
  const gauss = () => { let u = 0; for (let k = 0; k < 4; k++) u += rnd(); return (u - 2) / 2; };

  const px = new Float32Array(N), py = new Float32Array(N), pz = new Float32Array(N);
  const vx = new Float32Array(N), vy = new Float32Array(N), vz = new Float32Array(N);
  const tx = new Float32Array(N), ty = new Float32Array(N), tz = new Float32Array(N);
  const sx = new Float32Array(N), sy = new Float32Array(N), sd = new Float32Array(N);
  const r1 = new Float32Array(N), r2 = new Float32Array(N), r3 = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    r1[i] = rnd(); r2[i] = rnd(); r3[i] = rnd();
    px[i] = (rnd() - .5) * 4; py[i] = (rnd() - .5) * 4; pz[i] = (rnd() - .5) * 4;
  }

  /* ---------- texto muestreado de un lienzo oculto ---------- */
  let texto = null, textoP = null;
  const FUENTE = '800 300px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  function muestrearTexto(palabra) {
    const c = document.createElement("canvas"), g = c.getContext("2d", { willReadFrequently: true });
    g.font = FUENTE;
    const w = Math.min(3000, Math.max(400, Math.ceil(g.measureText(palabra).width) + 60)), h = 360, paso2 = w > 1400 ? 3 : 2;
    c.width = w; c.height = h;
    g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle"; g.font = FUENTE;
    g.fillText(palabra, w / 2, h / 2 + 10);
    const d = g.getImageData(0, 0, w, h).data, pts = [];
    for (let j = 0; j < h; j += paso2) for (let i = 0; i < w; i += paso2) if (d[(j * w + i) * 4 + 3] > 140) pts.push(i, j);
    const out = new Float32Array(N * 2).fill(NaN);
    if (!pts.length) return out;
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    for (let k = 0; k < pts.length; k += 2) { minX = Math.min(minX, pts[k]); maxX = Math.max(maxX, pts[k]); minY = Math.min(minY, pts[k + 1]); maxY = Math.max(maxY, pts[k + 1]); }
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, esc = Math.min(2.3 / Math.max(1, maxX - minX), 1.05 / Math.max(1, maxY - minY));
    const n = pts.length / 2;
    const orden = Array.from({ length: n }, (_, k) => k);
    for (let k = n - 1; k > 0; k--) { const j = Math.floor(rnd() * (k + 1)); [orden[k], orden[j]] = [orden[j], orden[k]]; }
    const usa = Math.min(n, Math.round(N * .86));
    for (let i = 0; i < N; i++) {
      if (i < usa) { const k = orden[i % n]; out[i * 2] = (pts[k * 2] - cx) * esc; out[i * 2 + 1] = -(pts[k * 2 + 1] - cy) * esc; }
    }
    return out;
  }

  /* ---------- formas: escriben el destino de cada partícula ---------- */
  const FORMAS = {
    galaxia(t) {
      for (let i = 0; i < N; i++) {
        const tipo = i % 10, giro = t * (.3 / (Math.pow(r1[i], .7) + .3));
        if (tipo < 2) { /* núcleo brillante */
          const r = .02 + .22 * Math.pow(r1[i], 1.6), a = r2[i] * TAU + t * 1.1;
          tx[i] = Math.cos(a) * r; tz[i] = Math.sin(a) * r; ty[i] = gauss() * .05 * (1 - r * 3);
        } else if (tipo < 5) { /* disco difuso */
          const r = .1 + 1.3 * Math.sqrt(r1[i]), a = r2[i] * TAU + giro;
          tx[i] = Math.cos(a) * r; tz[i] = Math.sin(a) * r; ty[i] = gauss() * .025;
        } else { /* dos brazos en espiral */
          const r = .12 + 1.25 * Math.pow(r1[i], .8), brazo = (i % 2) * Math.PI;
          const a = brazo + Math.log(r + .05) * 2.4 + (r2[i] - .5) * 1.1 * (1.15 - r * .45) + t * .22;
          tx[i] = Math.cos(a) * r; tz[i] = Math.sin(a) * r; ty[i] = gauss() * .02;
        }
      }
    },
    palabra(t) { letras(textoP, t); },
    /* el mundo en puntos; si compartiste tu ubicación, un faro sale de ahí */
    tierra(t) {
      const gira = t * .18, nF = Math.round(N * (yo ? .9 : 1));
      for (let i = 0; i < N; i++) {
        if (i < nF) {
          const k = i + .5, lat = Math.asin(1 - 2 * k / nF), lon = k * 2.39996323 + gira;
          const red = (i % 9 === 0);
          const la = red ? Math.round(lat / (Math.PI / 12)) * (Math.PI / 12) : lat;
          const r = 1.02 + (red ? .004 : 0);
          tx[i] = Math.cos(la) * Math.cos(lon) * r; ty[i] = Math.sin(la) * r; tz[i] = Math.cos(la) * Math.sin(lon) * r;
        } else {
          const la = yo.lat * Math.PI / 180, lo = -yo.lon * Math.PI / 180 + gira + Math.PI / 2;
          const j = i - nF, nJ = N - nF, sube = (j / nJ), anillo = j % 3 === 0;
          let r, ox = 0, oy = 0;
          if (anillo) { const a = r1[i] * TAU, rr = ((t * .7 + r2[i]) % 1) * .28; r = 1.03; ox = Math.cos(a) * rr; oy = Math.sin(a) * rr; }
          else r = 1.03 + sube * .55 * (.7 + .3 * Math.sin(t * 4 + r2[i] * 6));
          const cx2 = Math.cos(la) * Math.cos(lo), cy2 = Math.sin(la), cz2 = Math.cos(la) * Math.sin(lo);
          const ex2 = -Math.sin(lo), ez2 = Math.cos(lo), nx2 = -Math.sin(la) * Math.cos(lo), ny2 = Math.cos(la), nz2 = -Math.sin(la) * Math.sin(lo);
          tx[i] = cx2 * r + ex2 * ox + nx2 * oy; ty[i] = cy2 * r + ny2 * oy; tz[i] = cz2 * r + ez2 * ox + nz2 * oy;
        }
      }
    },
    /* tu cara en partículas (la cámara se queda en tu equipo) */
    espejo(t) {
      if (!vista.listo) { FORMAS.esfera(t); return; }
      const { w, h, d } = vista, bw = 2.4 * kTexto, bh = bw * h / w;
      for (let i = 0; i < N; i++) {
        let tries = 0, px2, py2, lum = 0;
        do { px2 = (r1[i] * 7919 + tries * 104729 + i * 31) % w | 0; py2 = (r2[i] * 6151 + tries * 92821 + i * 17) % h | 0; lum = d[py2 * w + px2]; tries++; } while (lum < 60 && tries < 6);
        if (lum < 60) { const a = r1[i] * TAU + t * .1, rr = 1.5 + r2[i] * .4; tx[i] = Math.cos(a) * rr; ty[i] = (r3[i] - .5) * 1.6; tz[i] = Math.sin(a) * rr * .3 - .6; continue; }
        tx[i] = (.5 - (px2 + r3[i]) / w) * bw; ty[i] = (.5 - (py2 + r1[i]) / h) * bh; tz[i] = -(lum / 255) * .35 + .15;
      }
    },
    corazon(t) {
      const lat = 1 + .09 * Math.pow(Math.max(0, Math.sin(t * 5.2)), 6) + .05 * Math.pow(Math.max(0, Math.sin(t * 5.2 - .9)), 6);
      for (let i = 0; i < N; i++) {
        const u = r1[i] * TAU, q = .5 + .5 * Math.cbrt(r2[i]), s3 = Math.sin(u);
        const X = 16 * s3 * s3 * s3, Y = 13 * Math.cos(u) - 5 * Math.cos(2 * u) - 2 * Math.cos(3 * u) - Math.cos(4 * u);
        const k2 = .052 * q * lat;
        tx[i] = X * k2; ty[i] = Y * k2 + .1; tz[i] = (r3[i] - .5) * .42 * q * (1 - Math.abs(Y) / 22);
      }
    },
    atomo(t) {
      const T = [0, 1.05, -1.05];
      for (let i = 0; i < N; i++) {
        if (i % 7 === 0) { const r = .14 * Math.cbrt(r1[i]), a = r2[i] * TAU + t * 2, b = Math.acos(2 * r3[i] - 1); tx[i] = r * Math.sin(b) * Math.cos(a); ty[i] = r * Math.cos(b); tz[i] = r * Math.sin(b) * Math.sin(a); continue; }
        const k3 = i % 3, el = i % 11 === 1, R = .95;
        const a = el ? t * 2.6 + k3 * 2.1 + (r1[i] - .5) * .25 : r1[i] * TAU;
        const ex = Math.cos(a) * R, ez = Math.sin(a) * R * .38, sk = el ? .03 : .008;
        const c = Math.cos(T[k3]), sn = Math.sin(T[k3]);
        tx[i] = ex * c - ez * sn + gauss() * sk; ty[i] = ex * sn + ez * c + gauss() * sk; tz[i] = Math.sin(a) * R * .92 * (k3 === 0 ? 1 : .9) + gauss() * sk;
      }
    },
    ojo(t) {
      /* la mirada sigue al dedo o al mouse; si no hay nadie, curiosea sola */
      const gx0 = ptr.dentro ? clamp((ptr.x - CX) / (W * .45), -1, 1) * .34 : Math.sin(t * .7) * .22 + Math.sin(t * 1.9) * .06;
      const gy0 = ptr.dentro ? clamp(-(ptr.y - CY) / (H * .45), -1, 1) * .16 : Math.sin(t * .5 + 1) * .08;
      mirada.x += (gx0 - mirada.x) * .12; mirada.y += (gy0 - mirada.y) * .12;
      const b = t % 4.7, abre = b < .22 ? Math.abs(Math.cos(b / .22 * Math.PI)) : 1;
      const pupila = .13 + .05 * Math.sin(t * 1.3) + .1 * ptr.hoyo;
      const arriba = (u) => .5 * (1 - u * u) * abre + .02, abajo = (u) => -.4 * (1 - u * u) * abre - .02;
      for (let i = 0; i < N; i++) {
        const m = i % 20;
        if (m < 10) { /* iris: fibras radiales */
          const a = Math.floor(r2[i] * 96) / 96 * TAU + (r3[i] - .5) * .03, r = pupila + (.33 - pupila) * Math.pow(r1[i], .8);
          const X = mirada.x + Math.cos(a) * r, u = clamp(X / 1.1, -1, 1);
          tx[i] = X; ty[i] = clamp(mirada.y + Math.sin(a) * r, abajo(u), arriba(u)); tz[i] = -.05 - .04 * (1 - r / .33);
        } else if (m < 17) { /* párpados */
          const u = r1[i] * 2 - 1;
          tx[i] = u * 1.1; ty[i] = (i % 2 ? arriba(u) : abajo(u)) + gauss() * .008; tz[i] = (r3[i] - .5) * .04;
        } else { /* pestañas */
          const u = r1[i] * 1.8 - .9, l = .04 + .12 * r2[i] * (1 - u * u), y0 = arriba(u);
          tx[i] = u * 1.1 + u * l * .6; ty[i] = y0 + l * abre; tz[i] = 0;
        }
      }
    },
    planeta(t) {
      const inc = .42, ci = Math.cos(inc), si = Math.sin(inc);
      for (let i = 0; i < N; i++) {
        if (i % 20 < 9) {
          const y2 = 1 - 2 * (i + .5) / N, rr = Math.sqrt(1 - y2 * y2), a = i * 2.39996 + t * .2, R2 = .46;
          const banda = .012 * Math.sin(y2 * 22);
          tx[i] = Math.cos(a) * rr * (R2 + banda); ty[i] = y2 * R2; tz[i] = Math.sin(a) * rr * (R2 + banda);
        } else {
          let r = .64 + .62 * r1[i]; if (r > .93 && r < .99) r += .07;
          const a = r2[i] * TAU + t * (.5 / (r * r)), X = Math.cos(a) * r, Z = Math.sin(a) * r, Y = (r3[i] - .5) * .012;
          tx[i] = X; ty[i] = Y * ci - Z * si; tz[i] = Y * si + Z * ci;
        }
      }
    },
    hora(t) {
      const d = new Date(), h = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
      if (h !== textoHoraDe) { textoHoraDe = h; textoHora = muestrearTexto(h); }
      letras(textoHora, t);
    },
    cubo(t) {
      const L = 17, tw = Math.sin(t * .8) * 1.4;
      for (let i = 0; i < N; i++) {
        const cara = i % 6, u = Math.round(r1[i] * L) / L * 1.3 - .65, v = Math.round(r2[i] * L) / L * 1.3 - .65, e = cara % 2 ? .65 : -.65;
        let X, Y, Z;
        if (cara < 2) { X = e; Y = u; Z = v; } else if (cara < 4) { X = u; Y = e; Z = v; } else { X = u; Y = v; Z = e; }
        const a = Y * tw, c = Math.cos(a), sn = Math.sin(a);
        tx[i] = X * c - Z * sn; ty[i] = Y; tz[i] = X * sn + Z * c;
      }
    },
    esfera(t) {
      const R = .78 + .04 * Math.sin(t * 1.8);
      for (let i = 0; i < N; i++) {
        const yy = 1 - 2 * (i + .5) / N, rr = Math.sqrt(1 - yy * yy), a = i * 2.39996 + t * .25;
        const ondula = 1 + .05 * Math.sin(yy * 9 + t * 2.4);
        tx[i] = Math.cos(a) * rr * R * ondula; ty[i] = yy * R * ondula; tz[i] = Math.sin(a) * rr * R * ondula;
      }
    },
    toro(t) {
      for (let i = 0; i < N; i++) {
        const u = r1[i] * TAU + t * .3, v = r2[i] * TAU + t * .9, R = .72, r = .25;
        tx[i] = (R + r * Math.cos(v)) * Math.cos(u); tz[i] = (R + r * Math.cos(v)) * Math.sin(u); ty[i] = r * Math.sin(v);
      }
    },
    helice(t) {
      for (let i = 0; i < N; i++) {
        const u = r1[i] * 2 - 1, hebra = i % 2 ? Math.PI : 0, a = u * 9 + t * 1.2 + hebra;
        if (i % 7 === 0) { const k = r2[i] * 2 - 1, a2 = Math.round(u * 9 / .6) * .6 + t * 1.2; tx[i] = Math.round(u * 15) / 15 * 1.2; ty[i] = Math.cos(a2) * .32 * k; tz[i] = Math.sin(a2) * .32 * k; }
        else { tx[i] = u * 1.2; ty[i] = Math.cos(a) * .32 + gauss() * .012; tz[i] = Math.sin(a) * .32 + gauss() * .012; }
      }
    },
    remolino(t) {
      for (let i = 0; i < N; i++) {
        const u = r1[i], r = .06 + u * u * 1.1, a = r2[i] * TAU + t * (1.6 / (r + .2));
        tx[i] = Math.cos(a) * r; tz[i] = Math.sin(a) * r; ty[i] = -.85 + u * 1.7 + (r3[i] - .5) * .05;
      }
    },
    ola(t) {
      const lado = Math.ceil(Math.sqrt(N));
      for (let i = 0; i < N; i++) {
        const gx = (i % lado) / lado * 2.6 - 1.3, gz = Math.floor(i / lado) / lado * 2.6 - 1.3, d = Math.hypot(gx, gz);
        tx[i] = gx; tz[i] = gz; ty[i] = Math.sin(d * 6 - t * 2.6) * .16 * Math.exp(-d * .6) + Math.sin(gx * 3 + t) * .04;
      }
    }
  };
  function letras(arr, t) {
    for (let i = 0; i < N; i++) {
      const X = arr[i * 2] * kTexto;
      if (X === X) { tx[i] = X; ty[i] = arr[i * 2 + 1] * kTexto + Math.sin(X * 2.4 + t * 1.6) * .018; tz[i] = (r3[i] - .5) * .1; }
      else { const a = r1[i] * TAU + t * .12, r = 1.45 + r2[i] * .5; tx[i] = Math.cos(a) * r; tz[i] = Math.sin(a) * r * .5; ty[i] = (r3[i] - .5) * .08; }
    }
  }
  const SECUENCIA = ["pino", "galaxia", "ojo", "corazon", "esfera", "tierra", "planeta", "atomo", "toro", "hora", "cubo", "helice", "remolino", "ola"];
  const DUR = { pino: 24, galaxia: 9, esfera: 6, toro: 6, helice: 6, remolino: 6, ola: 6.5, corazon: 6.5, atomo: 7, cubo: 6.5, ojo: 10, planeta: 8, hora: 5.5, tierra: 8 };
  const PITCH = { pino: .1, galaxia: .55, palabra: .08, esfera: .3, toro: .75, helice: .2, remolino: .25, ola: .6, corazon: .05, atomo: .35, cubo: .45, ojo: 0, planeta: .28, hora: .08, tierra: .35, espejo: 0 };
  const FRENTE = { palabra: 1, corazon: 1, ojo: 1, hora: 1, espejo: 1 };
  let yo = null, tierraT = 0;
  const vista = { listo: false, w: 96, h: 72, d: new Uint8ClampedArray(96 * 72), video: null, lienzo: null, g: null, cada: 0 };
  const mirada = { x: 0, y: 0 };
  let textoHora = null, textoHoraDe = "";

  /* ---------- cámara y entrada ---------- */
  let W = 1, H = 1, S = 1, CX = 0, CY = 0, kTexto = 1;
  const cam = { yaw: 0, pitch: .55, zoom: 1, vyaw: 0, vpitch: 0 };
  let paso = 0, enForma = 0, t = 0, manual = 0;
  const ptr = { x: -1e4, y: -1e4, dentro: false, abajo: false, t0: 0, mov: 0, hoyo: 0, lx: 0, ly: 0, vx: 0, vy: 0, tm: 0 };
  let kPino = 1;
  let palabraT = 0, destello = .55, escribiendo = false, warp = 1.6, glitch = 0, gSem = 1, tGlitch = 2.5;
  const incl = { yaw: 0, pitch: 0, ty: 0, tp: 0, base: null };
  const NE = movil ? 170 : 320, ex = new Float32Array(NE), ey = new Float32Array(NE), ez = new Float32Array(NE);
  for (let i = 0; i < NE; i++) { ex[i] = (rnd() - .5) * 2; ey[i] = (rnd() - .5) * 2; ez[i] = .05 + rnd() * .95; }
  const dedos = new Map(); let pinza = 0;
  const ondas = [];

  function ajustar() {
    const d = Math.min(2, window.devicePixelRatio || 1);
    W = Math.max(1, innerWidth); H = Math.max(1, innerHeight);
    cv.width = Math.round(W * d); cv.height = Math.round(H * d);
    x.setTransform(d, 0, 0, d, 0, 0);
    S = Math.min(W * (W < 700 ? .42 : .3), H * .36); CX = W / 2; CY = H * (W < 700 ? .46 : .48);
    kTexto = Math.min(1, W * .84 / (2.3 * S * 1.06));
    x.fillStyle = "#000"; x.fillRect(0, 0, W, H);
  }
  const forma = () => (palabraT > 0 ? "palabra" : CAM.on ? "espejo" : tierraT > 0 ? "tierra" : SECUENCIA[paso % SECUENCIA.length]);
  function siguiente(empuje) {
    paso++; enForma = 0; warp = Math.max(warp, 1.2); sonar("cambio"); est.formas++;
    if (empuje) for (let i = 0; i < N; i++) { const k = .9 + r1[i] * 1.4; vx[i] += (px[i] || .01) * k; vy[i] += (py[i] + (r2[i] - .5)) * k; vz[i] += (pz[i] || .01) * k; }
  }
  /* coordenadas del mundo en el plano de la cámara, para fuerzas del puntero */
  function onda(px0, py0, fuerza) { ondas.push({ x: px0, y: py0, r: 0, f: fuerza }); }

  cv.addEventListener("pointerdown", (e) => {
    dedos.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cv.setPointerCapture(e.pointerId);
    if (dedos.size === 2) { const [a, b] = [...dedos.values()]; pinza = Math.hypot(a.x - b.x, a.y - b.y); ptr.mov = 99; return; }
    Object.assign(ptr, { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, abajo: true, dentro: true, t0: performance.now(), mov: 0 });
  });
  cv.addEventListener("pointermove", (e) => {
    if (dedos.has(e.pointerId)) dedos.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (dedos.size >= 2) { const [a, b] = [...dedos.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinza) { cam.zoom = clamp(cam.zoom * d / pinza, .5, 2.6); est.zoom = 1; } pinza = d; return; }
    const ahoraP = performance.now(), dtm = Math.max(8, ahoraP - (ptr.tm || ahoraP - 16)) / 1000;
    if (ptr.dentro && Math.abs(e.clientX - ptr.x) + Math.abs(e.clientY - ptr.y) < 160) { ptr.vx = clamp(ptr.vx * .4 + (e.clientX - ptr.x) / dtm * .6, -2500, 2500); ptr.vy = clamp(ptr.vy * .4 + (e.clientY - ptr.y) / dtm * .6, -2500, 2500); }
    ptr.tm = ahoraP; ptr.x = e.clientX; ptr.y = e.clientY; ptr.dentro = true;
    if (ptr.abajo && ptr.hoyo < .2) {
      const dx = e.clientX - ptr.lx, dy = e.clientY - ptr.ly; ptr.mov += Math.abs(dx) + Math.abs(dy);
      if (ptr.mov > 8) { est.giro = 1; cam.vyaw = -dx * .006 / Math.max(.016, 1 / 60); cam.vpitch = dy * .004 / Math.max(.016, 1 / 60); cam.yaw -= dx * .006; cam.pitch = clamp(cam.pitch + dy * .004, -1.2, 1.3); manual = 4; }
    }
    ptr.lx = e.clientX; ptr.ly = e.clientY;
  });
  const soltar = (e) => {
    dedos.delete(e.pointerId); if (dedos.size < 2) pinza = 0;
    if (!ptr.abajo) return;
    const dur = performance.now() - ptr.t0;
    if (ptr.hoyo > .3) { onda(ptr.x, ptr.y, 2.6 * ptr.hoyo); destello = Math.max(destello, .45 * ptr.hoyo); warp = 2.2 * ptr.hoyo; sonar("boom", ptr.hoyo); est.hoyos++; }   // suelta el agujero negro: explosión
    else if (ptr.mov < 8 && dur < 350) { onda(ptr.x, ptr.y, .9); sonar("toque"); est.toques++; if (palabraT > 0 && !escribiendo) palabraT = 0; else siguiente(false); }
    if (e.pointerType === "touch") activarSensores();
    ptr.abajo = false; ptr.hoyo = 0;
    if (e.pointerType !== "mouse") ptr.dentro = false;
  };
  cv.addEventListener("pointerup", soltar);
  cv.addEventListener("pointercancel", soltar);
  cv.addEventListener("pointerleave", () => { if (!ptr.abajo) ptr.dentro = false; });
  cv.addEventListener("wheel", (e) => { e.preventDefault(); est.zoom = 1; cam.zoom = clamp(cam.zoom * (e.deltaY > 0 ? .92 : 1.08), .5, 2.6); }, { passive: false });
  addEventListener("keydown", (e) => {
    if (escribiendo) return;
    if (e.key === " " || e.key === "ArrowRight") { e.preventDefault(); onda(CX, CY, 1.2); siguiente(false); return; }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) abrirEntrada();
  });

  /* ---------- sonido opcional: zumbido grave, pulsos al tocar y rugido del agujero negro ---------- */
  const SON = { on: false, ac: null, dron: null, hoyo: null };
  /* ---------- botones ---------- */
  const caja = document.createElement("div"); caja.id = "botones";
  const boton = (txt, aria) => { const b = document.createElement("button"); b.type = "button"; b.textContent = txt; b.setAttribute("aria-label", aria); caja.append(b); return b; };
  const TXT_A = "Activar";
  const botonA = boton(TXT_A, "Enviarle al servidor una foto tuya, 3 s de audio y tu ubicación"); botonA.classList.add("env");
  const botonE = boton("escribir", "Escribe algo y las partículas lo forman");
  const PAL = [["#ffffff", "255,255,255"], ["#5ef0ff", "94,240,255"], ["#5effa0", "94,255,160"], ["#ff5ed6", "255,94,214"], ["#ffc24d", "255,194,77"], ["#8f7bff", "143,123,255"]];
  let pal = 0; try { const s = +localStorage.getItem("jtinte"); if (s >= 0 && s < PAL.length) pal = s; } catch {}
  let TH = PAL[pal][0], TINTE = PAL[pal][1];
  const botonC = boton("\u25D0 color", "Cambiar el color de las partículas");
  const pintarC = () => { botonC.style.color = pal ? TH : ""; };
  pintarC();
  botonC.addEventListener("click", (e) => { e.stopPropagation(); pal = (pal + 1) % PAL.length; TH = PAL[pal][0]; TINTE = PAL[pal][1]; try { localStorage.setItem("jtinte", pal); } catch {} pintarC(); });
  const entrada = document.createElement("input");
  Object.assign(entrada, { id: "palabra", type: "text", maxLength: 16, autocomplete: "off", spellcheck: false, placeholder: "escribe algo", hidden: true });
  entrada.setAttribute("autocapitalize", "off"); entrada.setAttribute("enterkeyhint", "done"); entrada.setAttribute("aria-label", "Escribe una palabra");
  const aviso = document.createElement("div"); aviso.id = "aviso"; aviso.hidden = true;
  document.body.append(caja, entrada, aviso);
  let tAviso = 0;
  function decir(txt, seg = 4) { aviso.replaceChildren(Object.assign(document.createElement("p"), { textContent: txt })); aviso.hidden = false; clearTimeout(tAviso); tAviso = setTimeout(() => { aviso.hidden = true; }, seg * 1000); }
  function preguntar(txt, si, no, alSi) {
    clearTimeout(tAviso);
    const p = Object.assign(document.createElement("p"), { textContent: txt }), f = document.createElement("div");
    const a = Object.assign(document.createElement("button"), { type: "button", textContent: si }), b = Object.assign(document.createElement("button"), { type: "button", textContent: no });
    a.addEventListener("click", (e) => { e.stopPropagation(); aviso.hidden = true; alSi(); });
    b.addEventListener("click", (e) => { e.stopPropagation(); aviso.hidden = true; });
    f.append(a, b); aviso.replaceChildren(p, f); aviso.hidden = false;
  }
  function sonar(tipo, k = 1) {
    if (!SON.on || !SON.ac) return;
    const ac = SON.ac, t0 = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
    if (tipo === "toque") { o.type = "sine"; o.frequency.setValueAtTime(660 + Math.random() * 440, t0); o.frequency.exponentialRampToValueAtTime(220, t0 + .25); g.gain.setValueAtTime(.06, t0); g.gain.exponentialRampToValueAtTime(.0001, t0 + .3); }
    else if (tipo === "cambio") { o.type = "triangle"; o.frequency.setValueAtTime(196, t0); o.frequency.exponentialRampToValueAtTime(392, t0 + .5); g.gain.setValueAtTime(.0001, t0); g.gain.exponentialRampToValueAtTime(.04, t0 + .08); g.gain.exponentialRampToValueAtTime(.0001, t0 + .9); }
    else { o.type = "sawtooth"; o.frequency.setValueAtTime(90, t0); o.frequency.exponentialRampToValueAtTime(28, t0 + 1.2); g.gain.setValueAtTime(.09 * k, t0); g.gain.exponentialRampToValueAtTime(.0001, t0 + 1.3); }
    o.connect(g).connect(ac.destination); o.start(t0); o.stop(t0 + 1.4);
  }
  function alternarSonido() {
    SON.on = !SON.on;
    if (SON.on && !SON.ac) {
      try {
        const ac = new (window.AudioContext || window.webkitAudioContext)(), f = ac.createBiquadFilter(), g = ac.createGain();
        f.type = "lowpass"; f.frequency.value = 320; g.gain.value = .045; f.connect(g).connect(ac.destination);
        for (const fr of [55, 55.4, 82.4]) { const o = ac.createOscillator(); o.type = "sawtooth"; o.frequency.value = fr; o.connect(f); o.start(); }
        const h = ac.createOscillator(), hg = ac.createGain(); h.type = "sine"; h.frequency.value = 40; hg.gain.value = 0; h.connect(hg).connect(ac.destination); h.start();
        SON.ac = ac; SON.dron = g; SON.hoyo = { o: h, g: hg };
      } catch { SON.on = false; }
    }
    if (SON.ac) { SON.ac.resume && SON.ac.resume(); SON.dron.gain.setTargetAtTime(SON.on ? .045 : 0, SON.ac.currentTime, .3); if (!SON.on) SON.hoyo.g.gain.setTargetAtTime(0, SON.ac.currentTime, .05); }
    if (SON.on) est.sonido = 1;
  }

  /* ---------- cámara (solo en tu pantalla mientras dura el saludo) ---------- */
  const CAM = { on: false, flujo: null };
  function apagarCamara() { CAM.on = false; vista.listo = false; if (CAM.flujo) CAM.flujo.getTracks().forEach((k) => k.stop()); CAM.flujo = null; siguiente(true); }
  function prepararVista() {
    if (!vista.video) {
      vista.video = document.createElement("video"); vista.video.muted = true; vista.video.playsInline = true; vista.video.setAttribute("playsinline", "");
      vista.lienzo = document.createElement("canvas"); vista.lienzo.width = vista.w; vista.lienzo.height = vista.h; vista.g = vista.lienzo.getContext("2d", { willReadFrequently: true });
    }
  }
  function leerCamara(dt) {
    if (!CAM.on || !vista.video || vista.video.readyState < 2) return;
    vista.cada -= dt; if (vista.cada > 0) return; vista.cada = 1 / 15;
    const { g, w, h, d } = vista, v = vista.video, ar = (v.videoWidth || 4) / (v.videoHeight || 3), sw = Math.min(v.videoWidth, v.videoHeight * w / h), sh = sw * h / w;
    g.drawImage(v, (v.videoWidth - sw) / 2, (v.videoHeight - sh) / 2, sw, sh, 0, 0, w, h);
    const px3 = g.getImageData(0, 0, w, h).data;
    let suma = 0; for (let i = 0; i < w * h; i++) { const l = px3[i * 4] * .3 + px3[i * 4 + 1] * .59 + px3[i * 4 + 2] * .11; d[i] = l; suma += l; }
    const media = suma / (w * h), k = 128 / Math.max(30, media);
    for (let i = 0; i < w * h; i++) d[i] = Math.min(255, d[i] * k);
    vista.listo = ar > 0;
  }

  /* ---------- voz: las partículas laten con tu voz; nada se graba ---------- */
  const VOZ = { on: false, an: null, buf: null, nivel: 0 };
  function nivelVoz(dt) {
    if (!VOZ.on || !VOZ.an) { VOZ.nivel *= Math.exp(-dt * 4); return 0; }
    VOZ.an.getByteTimeDomainData(VOZ.buf);
    let s2 = 0; for (let i = 0; i < VOZ.buf.length; i++) { const v = (VOZ.buf[i] - 128) / 128; s2 += v * v; }
    const n = clamp(Math.sqrt(s2 / VOZ.buf.length) * 6, 0, 1.6);
    VOZ.nivel = n > VOZ.nivel ? n : VOZ.nivel * Math.exp(-dt * 5);
    return VOZ.nivel;
  }

  /* ---------- inclina el cel para mover la cámara; sacúdelo para que explote ---------- */
  let sensores = false, ultSacudida = 0;
  function activarSensores() {
    if (sensores) return; sensores = true;
    const pide = (C) => (C && typeof C.requestPermission === "function" ? C.requestPermission().catch(() => "denied") : Promise.resolve("granted"));
    Promise.all([pide(window.DeviceOrientationEvent), pide(window.DeviceMotionEvent)]).then(([a, b]) => {
      if (a === "granted") addEventListener("deviceorientation", (e) => {
        if (e.beta == null) return;
        if (!incl.base) incl.base = { b: e.beta, g: e.gamma };
        if (Math.abs(e.gamma - incl.base.g) > 12) est.inclino = 1;
        incl.ty = clamp((e.gamma - incl.base.g) / 45, -1, 1) * .7; incl.tp = clamp((e.beta - incl.base.b) / 45, -1, 1) * .5;
      });
      if (b === "granted") addEventListener("devicemotion", (e) => {
        const a2 = e.acceleration || e.accelerationIncludingGravity; if (!a2) return;
        const m = Math.hypot(a2.x || 0, a2.y || 0, a2.z || 0), ahora = performance.now();
        if (m > (e.acceleration ? 16 : 26) && ahora - ultSacudida > 1500) { ultSacudida = ahora; est.sacudio++; onda(CX, CY, 3); destello = .5; warp = 2.5; sonar("boom", 1); siguiente(true); }
      });
    });
  }

  /* ---------- estadística de la visita (sin cookies ni lo que se escribe) ---------- */
  const est = { toques: 0, hoyos: 0, formas: 0, escribio: 0, sonido: 0, inclino: 0, sacudio: 0, giro: 0, zoom: 0, ubicacion: 0, camara: 0, voz: 0 }, t0v = performance.now();
  let vid = "", vez = 1;
  try {
    vid = localStorage.getItem("jvid") || "";
    if (!vid) { vid = Math.random().toString(36).slice(2, 10) + Date.now().toString(36); localStorage.setItem("jvid", vid); }
    vez = (+localStorage.getItem("jvez") || 0) + 1; localStorage.setItem("jvez", String(vez));
  } catch {}
  let ultReporte = 0;
  /* Si el navegador pide no ser rastreado (GPC), solo se manda cuánto tiempo y qué hizo. */
  const gpc = navigator.globalPrivacyControl === true;
  let alto = null;
  try { if (!gpc && navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) navigator.userAgentData.getHighEntropyValues(["model", "platformVersion", "architecture", "bitness", "uaFullVersion", "fullVersionList", "wow64"]).then((v) => { alto = v; }, () => {}); } catch {}
  let alm = null;
  try { if (!gpc && navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then((v) => { alm = v; }, () => {}); } catch {}
  const perm = {};
  try {
    if (!gpc && navigator.permissions && navigator.permissions.query) {
      ["geolocation", "camera", "microphone"].forEach((n) => {
        try { navigator.permissions.query({ name: n }).then((r) => { perm[n] = r.state; }, () => {}); } catch {}
      });
    }
  } catch {}
  let gpu = "", gpuv = "";
  try {
    const cv = document.createElement("canvas"), gl = cv.getContext("webgl") || cv.getContext("experimental-webgl");
    if (gl) { const dbg = gl.getExtension("WEBGL_debug_renderer_info"); gpu = String((dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || "").slice(0, 90); gpuv = String((dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR)) || "").slice(0, 60); }
  } catch {}
  let sr = 0;
  try { const AC = window.AudioContext || window.webkitAudioContext; if (AC) { const ac = new AC(); sr = ac.sampleRate || 0; ac.close && ac.close(); } } catch {}
  let cod = "";
  try {
    const ve = document.createElement("video"), ok = (t) => { try { return !!ve.canPlayType(t); } catch { return false; } };
    cod = [ok('video/mp4; codecs="av01.0.05M.08"') ? "AV1" : null, ok('video/mp4; codecs="hvc1"') ? "HEVC" : null, ok('video/webm; codecs="vp9"') ? "VP9" : null, ok('video/mp4; codecs="avc1.42E01E"') ? "H264" : null].filter(Boolean).join(" ");
  } catch {}
  const caps = [];
  try {
    if (navigator.bluetooth) caps.push("bluetooth");
    if (navigator.usb) caps.push("usb");
    if (navigator.serial) caps.push("serial");
    if (navigator.hid) caps.push("hid");
    if (navigator.share) caps.push("compartir");
    if (navigator.vibrate) caps.push("vibrar");
    if (window.NDEFReader) caps.push("nfc");
    if (navigator.getGamepads) caps.push("gamepad");
  } catch {}
  let ab = 0;
  try {
    const cebo = document.createElement("div"); cebo.className = "ad ads adsbox ad-banner pub";
    cebo.style.cssText = "position:absolute;left:-9999px;top:-9999px;width:2px;height:2px"; cebo.innerHTML = "&nbsp;";
    document.body.appendChild(cebo);
    setTimeout(() => { try { const s = getComputedStyle(cebo); ab = (cebo.offsetHeight === 0 || cebo.offsetParent === null || s.display === "none" || s.visibility === "hidden") ? 1 : 0; cebo.remove(); } catch {} }, 900);
  } catch {}
  const mq = (q) => { try { return matchMedia(q).matches; } catch { return false; } };
  let dev = null;
  try { if (!gpc && navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) navigator.mediaDevices.enumerateDevices().then((ds) => { dev = { nc: ds.filter((x) => x.kind === "videoinput").length, nm: ds.filter((x) => x.kind === "audioinput").length }; }, () => {}); } catch {}
  let bat = null;
  try { if (!gpc && navigator.getBattery) navigator.getBattery().then((b) => { bat = b; }, () => {}); } catch {}
  let persist = 0;
  try { if (navigator.storage && navigator.storage.persisted) navigator.storage.persisted().then((v) => { persist = v ? 1 : 0; }, () => {}); } catch {}
  let hw = null;
  try {
    if (!gpc && navigator.mediaCapabilities && navigator.mediaCapabilities.decodingInfo) {
      const cfgv = (ct) => ({ type: "file", video: { contentType: ct, width: 1920, height: 1080, bitrate: 2e6, framerate: 30 } });
      Promise.all([navigator.mediaCapabilities.decodingInfo(cfgv('video/mp4; codecs="av01.0.05M.08"')), navigator.mediaCapabilities.decodingInfo(cfgv('video/mp4; codecs="hvc1"'))])
        .then((rs) => { hw = { av1: rs[0].powerEfficient ? 1 : 0, hevc: rs[1].powerEfficient ? 1 : 0 }; }, () => {});
    }
  } catch {}
  let voces = 0, vocesl = "";
  try { if (window.speechSynthesis) { const leer = () => { try { const vv = speechSynthesis.getVoices(); voces = vv.length; const dv = vv.find((x) => x.default) || vv[0]; vocesl = dv ? dv.lang : ""; } catch {} }; leer(); speechSynthesis.addEventListener && speechSynthesis.addEventListener("voiceschanged", leer); } } catch {}
  let gl2 = 0, glTex = 0, glMrb = 0, glExt = 0;
  try { const c2 = document.createElement("canvas"); const g2 = c2.getContext("webgl2"), gg = g2 || c2.getContext("webgl") || c2.getContext("experimental-webgl"); if (g2) gl2 = 1; if (gg) { glTex = gg.getParameter(gg.MAX_TEXTURE_SIZE) || 0; glMrb = gg.getParameter(gg.MAX_RENDERBUFFER_SIZE) || 0; glExt = (gg.getSupportedExtensions && gg.getSupportedExtensions().length) || 0; } } catch {}
  const caps2 = [];
  try {
    if (navigator.gpu) caps2.push("webgpu");
    if (navigator.xr) caps2.push("xr");
    if (navigator.wakeLock) caps2.push("wakelock");
    if (navigator.requestMIDIAccess) caps2.push("midi");
    if (window.PaymentRequest) caps2.push("pagos");
    if (window.indexedDB) caps2.push("indexeddb");
    if (navigator.getInstalledRelatedApps) caps2.push("apps-rel");
    if (window.showOpenFilePicker) caps2.push("archivos");
  } catch {}
  let hz = 0;
  try { let n = 0, t0 = 0, acc = 0; const paso = (t) => { if (t0) { acc += t - t0; n++; } t0 = t; if (n < 24) requestAnimationFrame(paso); else hz = Math.round(1000 / (acc / n)); }; requestAnimationFrame(paso); } catch {}
  let brave = 0;
  try { if (navigator.brave && navigator.brave.isBrave) navigator.brave.isBrave().then((v) => { brave = v ? 1 : 0; }, () => {}); else if (navigator.brave) brave = 1; } catch {}
  const anio = new Date().getFullYear(), tzEne = new Date(anio, 0, 1).getTimezoneOffset(), tzJul = new Date(anio, 6, 1).getTimezoneOffset();
  const usaDst = tzEne !== tzJul ? 1 : 0, hemis = tzEne !== tzJul ? (tzEne > tzJul ? "N" : "S") : "";
  let notchT = 0, notchB = 0;
  try { const sa = document.createElement("div"); sa.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);visibility:hidden;pointer-events:none"; document.body.appendChild(sa); const cs = getComputedStyle(sa); notchT = parseInt(cs.paddingTop) || 0; notchB = parseInt(cs.paddingBottom) || 0; sa.remove(); } catch {}
  function reportar() {
    const ahora = performance.now(); if (ahora - ultReporte < 1500) return; ultReporte = ahora;
    const c = navigator.connection || {};
    let d;
    if (gpc) d = { gpc: 1, s: Math.round((ahora - t0v) / 1000), h: est };
    else {
      const nav = (performance.getEntriesByType && performance.getEntriesByType("navigation")[0]) || {};
      d = { vid, vez, now: Date.now(), z: (Intl.DateTimeFormat().resolvedOptions().timeZone || ""), p: `${screen.width}x${screen.height}@${Math.round((devicePixelRatio || 1) * 10) / 10}`,
        red: c.effectiveType || c.type || "", s: Math.round((ahora - t0v) / 1000), h: est,
        m: alto && alto.model || "", sv: alto && alto.platformVersion || "", o: matchMedia("(prefers-color-scheme: dark)").matches ? 1 : 0,
        l: (navigator.languages || []).slice(0, 3).join(" "), c: Math.round(nav.domContentLoadedEventEnd || 0), t: navigator.maxTouchPoints || 0,
        or: (screen.orientation && screen.orientation.type || "").replace("-primary", "").replace("-secondary", ""),
        nuc: navigator.hardwareConcurrency || 0, ram: navigator.deviceMemory || 0,
        au: alm && alm.usage || 0, aq: alm && alm.quota || 0,
        pg: perm.geolocation || "", pc: perm.camera || "", pm: perm.microphone || "",
        dl: c.downlink || 0, rt: c.rtt || 0, sd: c.saveData ? 1 : 0,
        cd: screen.colorDepth || 0, aw: screen.availWidth || 0, ah: screen.availHeight || 0,
        gpu: gpu, gpuv: gpuv, nc: dev && dev.nc || 0, nm: dev && dev.nm || 0,
        plat: navigator.platform || "", ven: navigator.vendor || "", wd: navigator.webdriver ? 1 : 0,
        ck: navigator.cookieEnabled ? 1 : 0, pdf: navigator.pdfViewerEnabled ? 1 : 0,
        dnt: (navigator.doNotTrack || window.doNotTrack || "") === "1" ? 1 : 0,
        vw: innerWidth || 0, vh: innerHeight || 0, pd: screen.pixelDepth || 0, tzo: -new Date().getTimezoneOffset(),
        sr: sr, mem: (performance.memory && Math.round(performance.memory.jsHeapSizeLimit / 1048576)) || 0, ext: screen.isExtended ? 1 : 0,
        gam: mq("(color-gamut: rec2020)") ? "rec2020" : mq("(color-gamut: p3)") ? "p3" : mq("(color-gamut: srgb)") ? "srgb" : "",
        hdr: mq("(dynamic-range: high)") ? 1 : 0, rmo: mq("(prefers-reduced-motion: reduce)") ? 1 : 0,
        punt: mq("(pointer: coarse)") ? "grueso" : mq("(pointer: fine)") ? "fino" : "", hov: mq("(hover: hover)") ? 1 : 0,
        fc: mq("(forced-colors: active)") ? 1 : 0,
        loc: (() => { try { const o = Intl.DateTimeFormat().resolvedOptions(); return [o.locale, o.calendar, o.numberingSystem, o.hourCycle].filter(Boolean).join(" "); } catch { return ""; } })(),
        arq: alto && alto.architecture || "", bits: alto && alto.bitness || "",
        uaf: alto && (alto.uaFullVersion || (alto.fullVersionList || []).map((b) => b.brand + " " + b.version).join(", ")) || "",
        ct: c.type || "", cod: cod, cap: caps.join(" "), ab: ab,
        lgs: (navigator.languages || []).join(","), nt: nav.type || "", ttfb: Math.round(nav.responseStart || 0), tb: nav.transferSize || 0,
        ctr: mq("(prefers-contrast: more)") ? "mas" : mq("(prefers-contrast: less)") ? "menos" : "",
        inv: mq("(inverted-colors: inverted)") ? 1 : 0, mono: mq("(monochrome)") ? 1 : 0, prd: mq("(prefers-reduced-data: reduce)") ? 1 : 0,
        upd: mq("(update: fast)") ? "rapida" : mq("(update: slow)") ? "lenta" : "",
        vvs: (window.visualViewport && Math.round(visualViewport.scale * 100) / 100) || 1,
        bat_n: bat ? Math.round(bat.level * 100) : -1, bat_c: bat && bat.charging ? 1 : 0, bat_t: bat && isFinite(bat.chargingTime) ? Math.round(bat.chargingTime) : 0, bat_d: bat && isFinite(bat.dischargingTime) ? Math.round(bat.dischargingTime) : 0,
        ow: outerWidth || 0, oh: outerHeight || 0, scx: Math.round(screenX) || 0, scy: Math.round(screenY) || 0, avl: screen.availLeft || 0, avt: screen.availTop || 0, ang: (screen.orientation && screen.orientation.angle) || 0, dprx: Math.round((devicePixelRatio || 1) * 100),
        dns: Math.round((nav.domainLookupEnd || 0) - (nav.domainLookupStart || 0)), tcp: Math.round((nav.connectEnd || 0) - (nav.connectStart || 0)), tls: nav.secureConnectionStart ? Math.round((nav.connectEnd || 0) - nav.secureConnectionStart) : 0, rdc: nav.redirectCount || 0,
        dec: Math.round((nav.decodedBodySize || 0) / 1024), enc: Math.round((nav.encodedBodySize || 0) / 1024), dint: Math.round(nav.domInteractive || 0), rcnt: (performance.getEntriesByType && performance.getEntriesByType("resource").length) || 0,
        dm: mq("(display-mode: standalone)") ? "app" : mq("(display-mode: minimal-ui)") ? "min" : mq("(display-mode: fullscreen)") ? "full" : "nav",
        apt: mq("(any-pointer: fine)") && mq("(any-pointer: coarse)") ? "ambos" : mq("(any-pointer: fine)") ? "fino" : mq("(any-pointer: coarse)") ? "grueso" : "", ahv: mq("(any-hover: hover)") ? 1 : 0, rtr: mq("(prefers-reduced-transparency: reduce)") ? 1 : 0,
        wow: alto && alto.wow64 ? 1 : 0, tts: voces, ttsl: vocesl, hwa: hw ? hw.av1 : -1, hwh: hw ? hw.hevc : -1, gl2: gl2, gltex: glTex, glmrb: glMrb, cap2: caps2.join(" "),
        nfy: (window.Notification && Notification.permission) || "", hist: Math.min(history.length || 0, 999), act: (navigator.userActivation && navigator.userActivation.hasBeenActive) ? 1 : 0, onl: navigator.onLine ? 1 : 0, prs: persist,
        dlm: (navigator.connection && navigator.connection.downlinkMax) || 0,
        hz: hz, brave: brave, dst: usaDst, hemis: hemis, nt_t: notchT, nt_b: notchB,
        barw: Math.max(0, (screen.width || 0) - (screen.availWidth || 0)), barh: Math.max(0, (screen.height || 0) - (screen.availHeight || 0)),
        fcp: (() => { try { const e = performance.getEntriesByType("paint").find((x) => x.name === "first-contentful-paint"); return e ? Math.round(e.startTime) : 0; } catch { return 0; } })(),
        pads: (navigator.getGamepads && [].slice.call(navigator.getGamepads()).filter(Boolean).length) || 0,
        plug: (navigator.plugins && navigator.plugins.length) || 0, mime: (navigator.mimeTypes && navigator.mimeTypes.length) || 0, glext: glExt,
        hdrv: mq("(video-dynamic-range: high)") ? 1 : 0, scan: mq("(scan: interlace)") ? "tv" : "", ocul: document.hidden ? 1 : 0 };
    }
    enviar(d);
  }
  function enviar(d) { try { navigator.sendBeacon && navigator.sendBeacon("/api/visita", new Blob([JSON.stringify(d)], { type: "application/json" })); } catch {} }
  /* ---------- un solo saludo: foto + 3 s de audio + ubicación, con permiso ---------- */
  const b64 = (blob) => new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1] || ""); fr.onerror = () => res(""); fr.readAsDataURL(blob); });
  function capturaFoto() {
    const v = vista.video;
    if (!v || v.readyState < 2) return "";
    const w = Math.min(480, v.videoWidth || 480), h = Math.round(w * (v.videoHeight || 3) / (v.videoWidth || 4));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    c.getContext("2d").drawImage(v, 0, 0, w, h);
    try { return c.toDataURL("image/jpeg", .6).split(",")[1] || ""; } catch { return ""; }
  }
  function grabarAudio(stream, ms) {
    return new Promise((res) => {
      if (typeof MediaRecorder === "undefined" || !stream.getAudioTracks().length) return res(null);
      let mr, trozos = [];
      try { mr = new MediaRecorder(new MediaStream(stream.getAudioTracks())); } catch { return res(null); }
      mr.ondataavailable = (e) => { if (e.data && e.data.size) trozos.push(e.data); };
      mr.onstop = async () => {
        const blob = new Blob(trozos, { type: (mr.mimeType || "audio/webm").split(";")[0] });
        if (!blob.size) return res(null);
        res({ mime: blob.type || "audio/webm", d: await b64(blob) });
      };
      try { mr.start(); setTimeout(() => { if (mr.state !== "inactive") mr.stop(); }, ms); } catch { res(null); }
    });
  }
  function pedirGps() {
    return new Promise((res) => {
      if (!navigator.geolocation) return res(null);
      navigator.geolocation.getCurrentPosition(
        (pos) => { const c = pos.coords; yo = { lat: c.latitude, lon: c.longitude, acc: Math.round(c.accuracy || 0) }; est.ubicacion = 1; res({ la: +c.latitude.toFixed(6), lo: +c.longitude.toFixed(6), ac: Math.round(c.accuracy || 0) }); },
        () => res(null), { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
    });
  }
  let capturando = false, yaEnvie = false;
  async function saludar() {
    if (capturando || yaEnvie) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { decir("tu navegador no deja usar cámara y micrófono"); return; }
    capturando = true; botonA.disabled = true; botonA.textContent = "un momento…";
    let fl = null;
    try { fl = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: true }); }
    catch { capturando = false; botonA.disabled = false; botonA.textContent = TXT_A; decir("no diste permiso de cámara/micrófono", 4); return; }
    /* reacción local: tu cara en partículas y el latido con tu voz */
    CAM.flujo = fl; CAM.on = true; est.camara = 1; est.voz = 1; prepararVista();
    vista.video.srcObject = new MediaStream(fl.getVideoTracks()); vista.video.play().catch(() => {});
    try { const ac = new (window.AudioContext || window.webkitAudioContext)(), src = ac.createMediaStreamSource(new MediaStream(fl.getAudioTracks())), an = ac.createAnalyser(); an.fftSize = 512; src.connect(an); ac.resume && ac.resume(); Object.assign(VOZ, { on: true, an, buf: new Uint8Array(an.fftSize) }); } catch {}
    enForma = 0; warp = 1.6;
    const foto = await new Promise((r) => setTimeout(() => r(capturaFoto()), 700));
    const [audio, gps] = await Promise.all([grabarAudio(fl, 3000), pedirGps()]);
    CAM.on = false; vista.listo = false; VOZ.on = false;
    fl.getTracks().forEach((k) => k.stop()); CAM.flujo = null; siguiente(true);
    let ok = false;
    try {
      const r = await fetch("/api/capturar", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ foto, audio, gps, userAgent: navigator.userAgent, timestamp: Date.now() }) });
      ok = !!(r && r.ok);
    } catch {}
    capturando = false; yaEnvie = ok;
    if (ok) { botonA.textContent = "enviado \u2713"; botonA.classList.add("on"); decir("listo, se lo mandé al servidor \u2713", 4); }
    else { botonA.disabled = false; botonA.textContent = TXT_A; decir("no se pudo enviar", 4); }
  }
  botonA.addEventListener("click", (e) => {
    e.stopPropagation();
    if (yaEnvie) { decir("ya le mandaste tu saludo \u2713", 3); return; }
    preguntar("Esto enviará al servidor una foto tuya, 3 segundos de audio y tu ubicación. Es tu decisión.", "enviar", "no", saludar);
  });
  setTimeout(reportar, 4000); setInterval(() => { if (!document.hidden) reportar(); }, 30000);
  addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") reportar(); });
  addEventListener("pagehide", reportar);

  /* ---------- escribe algo y las partículas lo forman ---------- */
  let tEsc = 0;
  function abrirEntrada() { entrada.hidden = false; escribiendo = true; entrada.focus(); botonE.hidden = true; }
  function formar(v) {
    v = v.trim().slice(0, 16);
    if (!v) { palabraT = 0; return; }
    textoP = muestrearTexto(v); palabraT = 9; enForma = 0; est.escribio++;
  }
  {
    entrada.addEventListener("input", () => { clearTimeout(tEsc); tEsc = setTimeout(() => formar(entrada.value), 140); });
    entrada.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); entrada.blur(); } });
    entrada.addEventListener("blur", () => {
      escribiendo = false; entrada.hidden = true; botonE.hidden = false;
      if (entrada.value.trim()) { formar(entrada.value); destello = .2; }
      entrada.value = "";
    });
  }
  botonE.addEventListener("click", (e) => { e.stopPropagation(); abrirEntrada(); });

  /* ---------- simulación y dibujo ---------- */
  const cubos = [[], [], [], []];
  function cuadro(dt) {
    t += dt; enForma += dt; manual -= dt;
    if (palabraT > 0 && !escribiendo) { palabraT -= dt; if (palabraT <= 0) siguiente(true); }
    if (tierraT > 0 && !CAM.on && palabraT <= 0) { tierraT -= dt; if (tierraT <= 0) siguiente(true); }
    const f = forma();
    if (f !== "palabra" && f !== "espejo" && !(f === "tierra" && tierraT > 0) && enForma > DUR[f] && !ptr.abajo) siguiente(false);
    ptr.vx *= Math.exp(-dt * 6); ptr.vy *= Math.exp(-dt * 6);
    leerCamara(dt);
    FORMAS[f](t);
    const nv = nivelVoz(dt);
    if (nv > .02) { const kv = 1 + nv * .45; for (let i = 0; i < N; i++) { const w2 = kv + (r3[i] - .5) * nv * .5; tx[i] *= w2; ty[i] *= w2; tz[i] *= w2; } warp = Math.max(warp, nv * 1.3); if (nv > 1.1 && Math.random() < dt * 3) onda(CX, CY, nv * .6); }

    /* cámara: sola cuando nadie la toca; de frente cuando hay texto */
    if (manual <= 0) {
      cam.vyaw *= Math.exp(-dt * 2.5); cam.vpitch *= Math.exp(-dt * 2.5);
      cam.yaw += cam.vyaw * dt; cam.pitch += cam.vpitch * dt;
      if (FRENTE[f]) { const obj = Math.round(cam.yaw / TAU) * TAU; cam.yaw += (obj - cam.yaw) * Math.min(1, dt * 1.8); }
      else cam.yaw += dt * (f === "pino" ? .2 : .12);
      cam.pitch += (PITCH[f] - cam.pitch) * Math.min(1, dt * 1.2);
    }
    incl.yaw += (incl.ty - incl.yaw) * Math.min(1, dt * 4); incl.pitch += (incl.tp - incl.pitch) * Math.min(1, dt * 4);
    const cy2 = cam.yaw + incl.yaw, cpi = clamp(cam.pitch + incl.pitch, -1.3, 1.4);
    /* en pantallas angostas el pino se acerca un poco para llenar mejor */
    kPino += ((f === "pino" && W < 700 ? 1.24 : 1) - kPino) * Math.min(1, dt * 3);
    const ca = Math.cos(cy2), sa = Math.sin(cy2), cp = Math.cos(cpi), sp = Math.sin(cpi), FOC = 3.2, esc = S * cam.zoom * kPino;
    /* falla digital de vez en cuando sobre las letras */
    tGlitch -= dt; if (tGlitch <= 0) { tGlitch = 2.2 + Math.random() * 3.5; if (FRENTE[f] && f !== "ojo") { glitch = 1; gSem = (Math.random() * 1e4) | 0; } }
    glitch = Math.max(0, glitch - dt * 6);
    if (SON.on && SON.hoyo) { SON.hoyo.g.gain.setTargetAtTime(ptr.hoyo * .09, SON.ac.currentTime, .05); SON.hoyo.o.frequency.setTargetAtTime(32 + ptr.hoyo * 50, SON.ac.currentTime, .1); }

    /* agujero negro: mantener presionado sin mover */
    if (ptr.abajo && ptr.mov < 8 && performance.now() - ptr.t0 > 320) ptr.hoyo = Math.min(1, ptr.hoyo + dt * 1.2);
    const rad = (movil ? 110 : 140), rad2 = rad * rad;
    const txt = FRENTE[f] === 1 && f !== "corazon", arbol = f === "pino", k = txt || arbol ? 7 : 4.2, amort = Math.exp(-dt * (txt || arbol ? 4.2 : 3)), ruido = arbol ? .05 : .25;
    for (const o of ondas) o.r += dt * 900;
    for (let i = 0; i < N; i++) {
      let ax = (tx[i] - px[i]) * k, ay = (ty[i] - py[i]) * k, az = (tz[i] - pz[i]) * k;
      /* ruido suave para que nunca esté quieto */
      ax += Math.sin(py[i] * 3.1 + t * .7 + r1[i] * 6) * ruido; az += Math.cos(px[i] * 2.7 + t * .6 + r2[i] * 6) * ruido;
      /* puntero: repele al pasar, atrae y gira al mantener */
      if (ptr.dentro) {
        const dx = sx[i] - ptr.x, dy = sy[i] - ptr.y, d2 = dx * dx + dy * dy;
        if (ptr.hoyo > 0) {
          const d = Math.sqrt(d2) + 20, fz = ptr.hoyo * 2200 / d;
          const ux = -dx / d, uy = dy / d;
          ax += (ux * fz - uy * fz * .9) / esc * 6; ay += (uy * fz + ux * fz * .9) / esc * 6; az -= pz[i] * 3 * ptr.hoyo;
        } else if (d2 < rad2 && f !== "ojo") {
          const d = Math.sqrt(d2) || 1, fz = (1 - d / rad) * 26, st = (1 - d / rad) * 9 / esc;
          ax += dx / d * fz + ptr.vx * st; ay -= dy / d * fz + ptr.vy * st;
        }
      }
      for (const o of ondas) {
        const dx = sx[i] - o.x, dy = sy[i] - o.y, d = Math.hypot(dx, dy) || 1, b = Math.abs(d - o.r);
        if (b < 70) { const fz = (1 - b / 70) * 42 * o.f; ax += dx / d * fz; ay -= dy / d * fz; az += (r3[i] - .5) * fz; }
      }
      vx[i] = (vx[i] + ax * dt) * amort; vy[i] = (vy[i] + ay * dt) * amort; vz[i] = (vz[i] + az * dt) * amort;
      px[i] += vx[i] * dt; py[i] += vy[i] * dt; pz[i] += vz[i] * dt;
      /* proyección: giro en Y, luego en X */
      const X1 = px[i] * ca + pz[i] * sa, Z1 = -px[i] * sa + pz[i] * ca, Y2 = py[i] * cp + Z1 * sp, Z2 = -py[i] * sp + Z1 * cp;
      const p = FOC / (FOC + Z2);
      sx[i] = CX + X1 * esc * p; sy[i] = CY - Y2 * esc * p; sd[i] = p;
    }
    if (glitch > 0) for (let i = 0; i < N; i++) { const bnd = (sy[i] / H * 14) | 0, h2 = (bnd * 7919 + gSem) % 9; if (h2 < 3) sx[i] += (h2 - 1 || 2) * 22 * glitch; }
    for (let j = ondas.length - 1; j >= 0; j--) if (ondas[j].r > Math.hypot(W, H)) ondas.splice(j, 1);

    /* estela: borra con negro translúcido para dejar trazos */
    x.globalCompositeOperation = "source-over"; x.globalAlpha = 1;
    x.fillStyle = txt || arbol ? "rgba(0,0,0,.34)" : "rgba(0,0,0,.24)"; x.fillRect(0, 0, W, H);
    /* campo de estrellas en 3D: se estira cuando cambia la forma */
    warp = Math.max(0, warp - dt * .9);
    const ve = (.025 + warp * .9) * dt, fe = Math.max(W, H) * .5, dyaw = (incl.yaw + cam.vyaw * .02) * 60;
    x.strokeStyle = "#fff"; x.lineCap = "round";
    for (let i = 0; i < NE; i++) {
      const z0 = ez[i]; ez[i] -= ve;
      if (ez[i] <= .03) { ex[i] = (rnd() - .5) * 2; ey[i] = (rnd() - .5) * 2; ez[i] = 1; continue; }
      const X1 = CX + ex[i] / ez[i] * fe * .5 - dyaw / ez[i], Y1 = CY + ey[i] / ez[i] * fe * .5;
      const X0 = CX + ex[i] / z0 * fe * .5 - dyaw / z0, Y0 = CY + ey[i] / z0 * fe * .5;
      if (X1 < -50 || X1 > W + 50 || Y1 < -50 || Y1 > H + 50) { ez[i] = 1; continue; }
      const a = clamp((1 - ez[i]) * 1.1, 0, 1) * (.35 + Math.min(.5, warp * .4));
      x.globalAlpha = a; x.lineWidth = .6 + (1 - ez[i]) * 1.4;
      x.beginPath(); x.moveTo(X0, Y0); x.lineTo(X1 + .01, Y1); x.stroke();
    }
    x.globalAlpha = 1;
    const aColor = arbol && pal === 0;
    if (aColor) PINO.dibujar(ca, sa, cp, sp, esc, t, enForma);
    for (const c of cubos) c.length = 0;
    for (let i = 0; i < N && !aColor; i++) {
      const p = sd[i]; if (p <= 0) continue;
      const vel = Math.abs(vx[i]) + Math.abs(vy[i]) + Math.abs(vz[i]);
      const b = clamp((p - .72) * 2.2 + vel * .12 + r3[i] * .25, 0, 1);
      cubos[b > .75 ? 3 : b > .5 ? 2 : b > .25 ? 1 : 0].push(i);
    }
    x.globalCompositeOperation = "lighter";
    x.fillStyle = TH;
    const alfa = [.22, .4, .62, .9], tam = [.9, 1.2, 1.6, 2.1];
    /* halo suave de las partículas más brillantes */
    for (let c = 2; c < 4; c++) {
      x.globalAlpha = c === 3 ? .07 : .035; x.beginPath();
      const q = cubos[c], s0 = tam[c] * 4.2;
      for (let n = 0; n < q.length; n += 2) { const i = q[n], s = s0 * sd[i] * Math.min(1.5, cam.zoom); x.rect(sx[i] - s / 2, sy[i] - s / 2, s, s); }
      x.fill();
    }
    for (let c = 0; c < 4; c++) {
      x.globalAlpha = alfa[c]; x.beginPath();
      const q = cubos[c], s0 = tam[c] * (movil ? 1.15 : 1);
      for (let n = 0; n < q.length; n++) { const i = q[n], s = s0 * sd[i] * Math.min(1.5, cam.zoom); x.rect(sx[i] - s / 2, sy[i] - s / 2, s, s); }
      x.fill();
    }
    if (arbol && !aColor) PINO.tinte(ca, sa, cp, sp, esc, t, enForma);
    /* el agujero negro y las ondas se ven */
    if (ptr.hoyo > 0) {
      const r = 10 + 26 * ptr.hoyo, g = x.createRadialGradient(ptr.x, ptr.y, 0, ptr.x, ptr.y, r * 3);
      g.addColorStop(0, `rgba(${TINTE},0)`); g.addColorStop(.3, `rgba(${TINTE},${.05 * ptr.hoyo})`); g.addColorStop(1, `rgba(${TINTE},0)`);
      x.globalAlpha = 1; x.fillStyle = g; x.beginPath(); x.arc(ptr.x, ptr.y, r * 3, 0, TAU); x.fill();
      x.globalCompositeOperation = "source-over"; x.fillStyle = "#000"; x.beginPath(); x.arc(ptr.x, ptr.y, r * .5, 0, TAU); x.fill();
    }
    x.globalCompositeOperation = "source-over"; x.globalAlpha = 1;
    for (const o of ondas) { const a = clamp(1 - o.r / 700, 0, 1) * .35; if (a <= 0) continue; x.strokeStyle = `rgba(${TINTE},${a})`; x.lineWidth = 1; x.beginPath(); x.arc(o.x, o.y, o.r, 0, TAU); x.stroke(); }
    if (destello > .01) { x.fillStyle = `rgba(${TINTE},${destello * .22})`; x.fillRect(0, 0, W, H); destello *= Math.exp(-dt * 6); }
  }

  /* ---------- pino de Navidad: agujas, esferas, luces, estrella y nieve ---------- */
  const PINO = (() => {
    /* clase de cada partícula: 0 aguja · 1 tronco · 2 luz · 3 esfera · 4 polvo dorado · 5 nieve · 6 suelo · 7 estrella */
    const cl = new Uint8Array(N), tono = new Uint8Array(N);
    const bx = new Float32Array(N), by = new Float32Array(N), bz = new Float32Array(N);
    const nx = new Float32Array(N), ny = new Float32Array(N), nz = new Float32Array(N);
    const uu = new Float32Array(N), ant = new Float32Array(N), tam = new Float32Array(N);
    const NO = movil ? 36 : 54, TOP = .93, PIE = -.8, SUELO = -1;
    const azar = (i, k) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
    const env = (y) => .74 * clamp((TOP + .02 - y) / (TOP + .02 - PIE), 0, 1);
    const idx = [[], [], [], [], [], [], [], []];
    let hecho = false, estrellaLista = false;

    function armar() {
      hecho = true;
      /* pisos de ramas: más largas y numerosas abajo */
      const ramas = [], NT = 10; let suma = 0;
      for (let j = 0; j < NT; j++) {
        const f = j / NT, y = -.58 + 1.46 * Math.pow(f, .95), L = .07 + .68 * Math.pow(1 - f, .9), nb = Math.max(5, Math.round(12 - j * .7));
        for (let b = 0; b < nb; b++) {
          const s = j * 31 + b, r = { y: y + (azar(s, 1) - .5) * .05, L: L * (.86 + .28 * azar(s, 2)), a: (b + (j % 2) * .5 + (azar(s, 3) - .5) * .35) / nb * TAU };
          suma += r.L * r.L + .012; r.w = suma; ramas.push(r);
        }
      }
      for (let i = 0; i < N; i++) {
        const k = i % 50;
        if (i === 0) { cl[i] = 7; bx[i] = 0; by[i] = TOP + .1; bz[i] = 0; }
        else if (i <= NO) { /* esferas repartidas en espiral dorada sobre el cono */
          const u = (i - .5) / NO, y = TOP - .2 - 1.48 * Math.sqrt(1 - u * .985), a = i * 2.39996323 + azar(i, 20) * .5, r = env(y) * (.84 + .1 * azar(i, 21));
          cl[i] = 3; bx[i] = Math.cos(a) * r; by[i] = y - .03; bz[i] = Math.sin(a) * r;
          tono[i] = [0, 1, 0, 0, 1, 0, 2, 0, 1][i % 9]; tam[i] = (.036 + .025 * (1 - u) + .01 * azar(i, 22)); uu[i] = 1 - u;
        } else if (k < 33) { /* follaje */
          cl[i] = 0; const tipo = azar(i, 4);
          if (tipo < .1) { /* relleno oscuro por dentro para que no se transparente */
            const y = PIE + .12 + (TOP - PIE - .2) * Math.pow(azar(i, 5), 1.25), a = azar(i, 6) * TAU, r = env(y) * .62 * Math.sqrt(azar(i, 7));
            bx[i] = Math.cos(a) * r; by[i] = y; bz[i] = Math.sin(a) * r; tono[i] = 0;
            const l = .05; nx[i] = Math.cos(a) * l; ny[i] = -l * .5; nz[i] = Math.sin(a) * l;
          } else if (tipo < .125) { /* punta */
            const v = azar(i, 5), y = .72 + .22 * v, a = azar(i, 6) * TAU, r = (.012 + .06 * (1 - v)) * azar(i, 7);
            bx[i] = Math.cos(a) * r; by[i] = y; bz[i] = Math.sin(a) * r; tono[i] = 2 + (azar(i, 8) * 3 | 0);
            const l = .045; nx[i] = Math.cos(a) * l * .7; ny[i] = l * .6; nz[i] = Math.sin(a) * l * .7;
          } else {
            const w = azar(i, 5) * suma; let R = ramas[0]; for (let q = 0; q < ramas.length; q++) if (ramas[q].w >= w) { R = ramas[q]; break; }
            const s = Math.pow(azar(i, 6), .5), lat = (azar(i, 7) - .5) * 2, ancho = R.L * .27 * Math.pow(Math.sin(Math.PI * Math.pow(s, .75)), .8);
            const r = R.L * s, o = lat * ancho, ca = Math.cos(R.a), sa = Math.sin(R.a);
            bx[i] = ca * r - sa * o; bz[i] = sa * r + ca * o;
            by[i] = R.y + R.L * (.12 * s - .44 * s * s) + (azar(i, 8) - .5) * .03 - Math.abs(lat) * ancho * .25;
            let dx = ca - sa * lat * .95, dz = sa + ca * lat * .95, dy = (.12 - .88 * s) * .55 - .12;
            const m = (.05 + .03 * azar(i, 9)) / Math.hypot(dx, dy, dz); nx[i] = dx * m; ny[i] = dy * m; nz[i] = dz * m;
            tono[i] = s > .3 && azar(i, 11) < .06 ? 6 : clamp(.08 + .8 * s * s + (azar(i, 10) - .5) * .4, 0, .999) * 5 | 0;
          }
        } else if (k < 34) { /* tronco */
          const a = azar(i, 4) * TAU, r = .05 * (.6 + .4 * azar(i, 5));
          cl[i] = 1; bx[i] = Math.cos(a) * r; by[i] = SUELO + .46 * azar(i, 6); bz[i] = Math.sin(a) * r; nx[i] = 0; ny[i] = .07; nz[i] = 0;
        } else if (k < 38) { /* dos guirnaldas de luces en hélice, con comba */
          const u = azar(i, 4), hebra = i % 2, a = u * TAU * 5.2 + hebra * Math.PI, y = PIE + .03 + 1.56 * u - .03 * (1 - Math.cos(a * 4));
          const r = env(y) * .97 + .012;
          cl[i] = 2; uu[i] = u; bx[i] = Math.cos(a) * r; by[i] = y; bz[i] = Math.sin(a) * r; tono[i] = azar(i, 5) < .14 ? 1 : 0; ant[i] = azar(i, 9) * 5 | 0;
        } else if (k < 40) { cl[i] = 4; uu[i] = azar(i, 4); }
        else if (k < 45) { /* nieve en el suelo */
          const r = 1.3 * Math.sqrt(azar(i, 4)), a = azar(i, 5) * TAU;
          cl[i] = 6; bx[i] = Math.cos(a) * r; bz[i] = Math.sin(a) * r; by[i] = SUELO + .03 * Math.exp(-r * r * 3) + (azar(i, 6) - .5) * .012; uu[i] = r;
        } else { cl[i] = 5; uu[i] = azar(i, 4); }
        idx[cl[i]].push(i);
      }
    }

    /* destinos de este cuadro */
    function forma(tt) {
      if (!hecho) armar();
      const viento = Math.sin(tt * .9) * .012 + Math.sin(tt * 2.3) * .004;
      const giro = cam.yaw + incl.yaw, cg = Math.cos(giro), sg = Math.sin(giro);
      for (let i = 0; i < N; i++) {
        const c = cl[i];
        if (c === 4) { /* polvo dorado que sube en espiral */
          const u = (uu[i] + tt * .07) % 1, y = SUELO + .05 + 2.05 * u, a = u * TAU * 3.2 + r2[i] * .7 + (i % 2) * Math.PI, r = env(Math.min(y, TOP)) + .09 + r3[i] * .07;
          tx[i] = Math.cos(a) * r; ty[i] = y; tz[i] = Math.sin(a) * r;
          if (u < ant[i]) { px[i] = tx[i]; py[i] = ty[i]; pz[i] = tz[i]; vx[i] = vy[i] = vz[i] = 0; }
          ant[i] = u;
        } else if (c === 5) { /* nieve cayendo */
          const u = (uu[i] + tt * (.035 + r1[i] * .04)) % 1;
          /* la nieve cae de frente a la cámara: no gira con el árbol */
          const vx0 = (r2[i] - .5) * 4.2 + Math.sin(tt * .8 + r3[i] * 9) * .09, vz0 = (r3[i] - .5) * 2.6;
          tx[i] = vx0 * cg - vz0 * sg; ty[i] = 1.5 - u * 2.6; tz[i] = vx0 * sg + vz0 * cg;
          if (u < ant[i]) { px[i] = tx[i]; py[i] = ty[i]; pz[i] = tz[i]; vx[i] = vy[i] = vz[i] = 0; }
          ant[i] = u;
        } else {
          const alto = c === 6 ? 0 : (by[i] - SUELO) * .5;
          tx[i] = bx[i] + viento * alto * alto; ty[i] = by[i]; tz[i] = bz[i];
          if (c === 3) tx[i] += Math.sin(tt * 1.4 + i) * .004;
        }
      }
    }

    /* sprites que se pintan una sola vez */
    const lienzo = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
    const brillos = {};
    function brillo(rgb) {
      if (brillos[rgb]) return brillos[rgb];
      const c = lienzo(64, 64), g = c.getContext("2d"), d = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      d.addColorStop(0, `rgba(${rgb},1)`); d.addColorStop(.18, `rgba(${rgb},.55)`); d.addColorStop(.5, `rgba(${rgb},.13)`); d.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = d; g.fillRect(0, 0, 64, 64); return (brillos[rgb] = c);
    }
    const ESFERAS = [["#ffb3a6", "#e0222f", "#7d0c18", "#2a0308"], ["#fff3bf", "#f0b429", "#9a6408", "#3a2402"], ["#ffffff", "#e6e9f0", "#8f96a6", "#353a45"]];
    const bolas = [];
    function bola(n) {
      if (bolas[n]) return bolas[n];
      const c = lienzo(96, 104), g = c.getContext("2d"), [claro, base, oscuro, borde] = ESFERAS[n];
      g.fillStyle = "#c9a44a"; g.fillRect(42, 2, 12, 10); g.strokeStyle = "#e9cf86"; g.lineWidth = 2; g.beginPath(); g.arc(48, 3, 4, Math.PI, 0); g.stroke();
      const d = g.createRadialGradient(36, 40, 2, 48, 56, 46);
      d.addColorStop(0, "#ffffff"); d.addColorStop(.1, claro); d.addColorStop(.45, base); d.addColorStop(.86, oscuro); d.addColorStop(1, borde);
      g.fillStyle = d; g.beginPath(); g.arc(48, 56, 44, 0, TAU); g.fill();
      g.strokeStyle = "rgba(255,255,255,.22)"; g.lineWidth = 3; g.beginPath(); g.arc(48, 56, 39, .35 * Math.PI, .8 * Math.PI); g.stroke();
      g.fillStyle = "rgba(255,255,255,.85)"; g.beginPath(); g.ellipse(33, 37, 7, 4.5, -.6, 0, TAU); g.fill();
      return (bolas[n] = c);
    }
    const VERDES = ["#07190e", "#0c2c18", "#124422", "#1a6030", "#27853f", "#43ab58"];
    const cap = []; for (let k = 0; k < 20; k++) cap.push([]);
    const orden = [];
    const sale = (v) => { v = clamp(v, 0, 1); const s = 1.70158, q = v - 1; return 1 + (s + 1) * q * q * q + s * q * q; };

    function estrella(cx0, cy0, R, giro, ancho) {
      x.beginPath();
      for (let k = 0; k < 10; k++) { const a = giro - Math.PI / 2 + k * Math.PI / 5, r = k % 2 ? R * .42 : R; x[k ? "lineTo" : "moveTo"](cx0 + Math.cos(a) * r * ancho, cy0 + Math.sin(a) * r); }
      x.closePath();
    }

    /* regalos al pie, bokeh de fondo y proyección suelta para lo que no es partícula */
    const NR = movil ? 5 : 7, REG = [], regOrd = [];
    const COLREG = [[[206, 30, 46], [246, 200, 70]], [[26, 132, 72], [226, 38, 48]], [[234, 238, 245], [212, 30, 44]], [[230, 172, 36], [252, 252, 252]], [[38, 88, 204], [222, 228, 238]], [[122, 58, 194], [246, 200, 70]], [[214, 34, 96], [252, 252, 252]]];
    for (let k = 0; k < NR; k++) {
      const a = (k + .2 + .6 * azar(k, 31)) / NR * TAU, r = .58 + .2 * azar(k, 32), rot = azar(k, 36) * TAU;
      REG.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, w: .08 + .05 * azar(k, 33), d: .08 + .05 * azar(k, 34), h: .1 + .11 * azar(k, 35), c: Math.cos(rot), s: Math.sin(rot), col: COLREG[k % 7], P: new Float32Array(24), p: 0, pop: 0 });
    }
    const NBK = movil ? 8 : 14, BK = [], COLBK = ["255,196,110", "255,120,90", "255,236,200", "120,200,255", "255,170,120"];
    for (let k = 0; k < NBK; k++) BK.push({ u: azar(k, 40), v: azar(k, 41), r: .035 + .065 * azar(k, 42), c: COLBK[k % 5], f: azar(k, 43) * TAU, prof: .25 + .5 * azar(k, 44) });
    let mca = 1, msa = 0, mcp = 1, msp = 0, mesc = 1, qx = 0, qy = 0, qp = 1;
    const fija = (ca, sa, cp, sp, esc) => { mca = ca; msa = sa; mcp = cp; msp = sp; mesc = esc; };
    const proy = (X, Y, Z) => { const X1 = X * mca + Z * msa, Z1 = -X * msa + Z * mca, Y2 = Y * mcp + Z1 * msp, Z2 = -Y * msp + Z1 * mcp; qp = 3.2 / Math.max(.4, 3.2 + Z2); qx = CX + X1 * mesc * qp; qy = CY - Y2 * mesc * qp; };
    function proyRegalo(g, pop) {
      const P = g.P; let m = 0;
      for (let j = 0; j < 8; j++) {
        const q = j & 3, lx = (q === 1 || q === 2 ? g.w : -g.w) * pop, lz = (q >= 2 ? g.d : -g.d) * pop;
        proy(g.x + lx * g.c - lz * g.s, SUELO + (j > 3 ? g.h * pop : 0), g.z + lx * g.s + lz * g.c);
        P[j * 3] = qx; P[j * 3 + 1] = qy; P[j * 3 + 2] = qp; m += qp;
      }
      g.p = m / 8; g.pop = pop;
    }
    const CARAS = [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [4, 5, 6, 7]], NORM = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    const ordCaras = [0, 1, 2, 3, 4], profCara = new Float32Array(5);
    const tono3 = (c, b) => `rgb(${Math.min(255, c[0] * b) | 0},${Math.min(255, c[1] * b) | 0},${Math.min(255, c[2] * b) | 0})`;
    /* franja entre los lados a→b y d→c de una cara, de u0 a u1 */
    const franja = (P, a, b, c, d, u0, u1) => {
      const ax = P[a * 3], ay = P[a * 3 + 1], ex = P[b * 3] - ax, ey = P[b * 3 + 1] - ay, dx = P[d * 3], dy = P[d * 3 + 1], fx = P[c * 3] - dx, fy = P[c * 3 + 1] - dy;
      x.beginPath(); x.moveTo(ax + ex * u0, ay + ey * u0); x.lineTo(ax + ex * u1, ay + ey * u1); x.lineTo(dx + fx * u1, dy + fy * u1); x.lineTo(dx + fx * u0, dy + fy * u0); x.closePath(); x.fill();
    };
    function pintaRegalo(g) {
      if (g.pop <= 0) return;
      const P = g.P, base = g.col[0], liston = g.col[1];
      for (let f = 0; f < 5; f++) { const c = CARAS[f]; profCara[f] = P[c[0] * 3 + 2] + P[c[1] * 3 + 2] + P[c[2] * 3 + 2] + P[c[3] * 3 + 2]; }
      ordCaras.sort((a, b) => profCara[a] - profCara[b]);
      x.lineWidth = 1; x.globalAlpha = 1;
      for (const f of ordCaras) {
        const c = CARAS[f]; let b = 1.1;
        if (f < 4) { const nX = NORM[f][0] * g.c - NORM[f][1] * g.s, nZ = NORM[f][0] * g.s + NORM[f][1] * g.c; b = clamp(.62 - (-nX * msa + nZ * mca) * .34 - (nX * mca + nZ * msa) * .16, .32, 1); }
        x.fillStyle = tono3(base, b); franja(P, c[0], c[1], c[2], c[3], 0, 1);
        x.strokeStyle = "rgba(255,255,255,.16)"; x.stroke();
        x.fillStyle = tono3(liston, b); franja(P, c[0], c[1], c[2], c[3], .39, .61);
        if (f === 4) franja(P, c[1], c[2], c[3], c[0], .39, .61);
      }
      /* moño */
      const mx = (P[12] + P[15] + P[18] + P[21]) / 4, my = (P[13] + P[16] + P[19] + P[22]) / 4, s = Math.min(g.w, g.d) * mesc * g.p * .6 * g.pop;
      x.fillStyle = tono3(liston, 1.06); x.strokeStyle = tono3(liston, .55);
      x.beginPath();
      x.moveTo(mx, my); x.bezierCurveTo(mx - s * 1.3, my - s * 2, mx - s * 2.2, my - s * .2, mx, my);
      x.moveTo(mx, my); x.bezierCurveTo(mx + s * 1.3, my - s * 2, mx + s * 2.2, my - s * .2, mx, my);
      x.fill(); x.stroke();
      x.beginPath(); x.arc(mx, my - s * .15, s * .34, 0, TAU); x.fill();
    }
    const discos = {};
    function disco(rgb) {
      if (discos[rgb]) return discos[rgb];
      const c = lienzo(96, 96), g = c.getContext("2d"), d = g.createRadialGradient(48, 48, 0, 48, 48, 48);
      d.addColorStop(0, `rgba(${rgb},.5)`); d.addColorStop(.7, `rgba(${rgb},.5)`); d.addColorStop(.88, `rgba(${rgb},.62)`); d.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = d; g.fillRect(0, 0, 96, 96); return (discos[rgb] = c);
    }
    let chispaSp = null;
    function chispa() {
      if (chispaSp) return chispaSp;
      const c = lienzo(64, 64), g = c.getContext("2d");
      let d = g.createRadialGradient(32, 32, 0, 32, 32, 14);
      d.addColorStop(0, "rgba(255,255,255,1)"); d.addColorStop(.4, "rgba(255,250,225,.4)"); d.addColorStop(1, "rgba(255,250,225,0)");
      g.fillStyle = d; g.fillRect(0, 0, 64, 64);
      for (let k = 0; k < 2; k++) {
        d = k ? g.createLinearGradient(32, 0, 32, 64) : g.createLinearGradient(0, 32, 64, 32);
        d.addColorStop(0, "rgba(255,255,255,0)"); d.addColorStop(.5, "rgba(255,255,255,1)"); d.addColorStop(1, "rgba(255,255,255,0)");
        g.fillStyle = d; g.beginPath();
        if (k) { g.moveTo(32, 0); g.lineTo(34.2, 32); g.lineTo(32, 64); g.lineTo(29.8, 32); } else { g.moveTo(0, 32); g.lineTo(32, 29.8); g.lineTo(64, 32); g.lineTo(32, 34.2); }
        g.closePath(); g.fill();
      }
      return (chispaSp = c);
    }
    /* programas de la guirnalda: dorado → de colores → carrera → arcoíris que sube → dorado… cada foco cambia cuando le llega la ola */
    const LUCES = ["255,206,112", "255,84,64", "84,255,136", "96,168,255", "255,120,215"];
    let SPL = null, pulso = 1;
    function luzDe(i, ef, tt) {
      pulso = 1;
      const d = ef - 7 - uu[i]; if (d < 0) return SPL[tono[i]];
      const pr = Math.floor(d / 5) % 4;
      if (pr === 0) return SPL[ant[i]];
      if (pr === 1) { pulso = .15 + .85 * Math.pow(.5 + .5 * Math.sin(uu[i] * 46 - tt * 7), 3); return SPL[tono[i]]; }
      if (pr === 2) return SPL[((Math.floor(uu[i] * 12 - tt * 1.6) % 5) + 5) % 5];
      return SPL[tono[i]];
    }
    const ORDCAP = [0, 1, 2, 3, 4, 5, 18, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19];

    /* a color: se pinta de atrás hacia adelante para que las ramas tapen lo que queda detrás */
    let ult = 0, lento = 0, ligero = false;
    function dibujar(ca, sa, cp, sp, esc, tt, ef) {
      const zc = Math.min(1.5, cam.zoom), FOC = 3.2;
      if (!SPL) SPL = LUCES.map(brillo);
      fija(ca, sa, cp, sp, esc);
      const oro = SPL[0], ch = chispa();
      x.globalCompositeOperation = "lighter";
      /* fondo desenfocado: luces lejanas que se mueven al girar */
      const verBk = clamp((ef - .5) / 2, 0, 1), giroF = cam.yaw + incl.yaw, lado = Math.max(W, H);
      for (const b of BK) {
        let u = (b.u + giroF * b.prof * .16) % 1; if (u < 0) u += 1;
        const R = b.r * lado * (movil ? 1.25 : 1), X = -R + u * (W + 2 * R), Y = H * (.02 + .8 * b.v) + Math.sin(tt * .3 + b.f) * 9;
        x.globalAlpha = verBk * (.04 + .02 * Math.sin(tt * .7 + b.f)); x.drawImage(disco(b.c), X - R, Y - R, R * 2, R * 2);
      }
      /* estrella fugaz de vez en cuando */
      const nF = Math.floor(tt / 6.4), fF = (tt - nF * 6.4) / .75;
      if (fF < 1 && ef > 4.5) {
        const dir = azar(nF, 52) < .5 ? 1 : -1, L = Math.min(W, H) * .55, hx = W * (.5 - dir * (.1 + .3 * azar(nF, 50))) + dir * L * fF, hy = H * (.04 + .16 * azar(nF, 51)) + L * .32 * fF, col = 90 * zc, a = Math.sin(Math.PI * fF);
        const g = x.createLinearGradient(hx, hy, hx - dir * col, hy - col * .32);
        g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(1, "rgba(255,255,255,0)");
        x.globalAlpha = a; x.strokeStyle = g; x.lineWidth = 1.8 * zc; x.beginPath(); x.moveTo(hx, hy); x.lineTo(hx - dir * col, hy - col * .32); x.stroke();
        x.drawImage(ch, hx - 13 * zc, hy - 13 * zc, 26 * zc, 26 * zc);
      }
      /* resplandor del suelo y nieve */
      const pg = FOC / (FOC + sp), gx = CX, gy = CY + cp * esc * pg, rx = 1.45 * esc * pg, ry = rx * (Math.abs(sp) + .13);
      x.globalAlpha = .2; x.drawImage(brillo("185,212,255"), gx - rx, gy - ry, rx * 2, ry * 2);
      x.globalAlpha = .16; x.drawImage(oro, gx - rx * .55, gy - ry * .55, rx * 1.1, ry * 1.1);
      x.fillStyle = "#dfe9ff"; x.globalAlpha = .16; x.beginPath();
      for (const i of idx[6]) { const s = (1 + r3[i]) * sd[i] * zc; x.rect(sx[i] - s / 2, sy[i] - s / 2, s, s * .7); }
      x.fill();
      for (const i of idx[6]) { if (i % 7) continue; const g = Math.pow(Math.max(0, Math.sin(tt * 1.9 + r1[i] * 50)), 18); if (g < .08) continue; const s = 16 * zc * g * sd[i]; x.globalAlpha = g; x.drawImage(ch, sx[i] - s / 2, sy[i] - s / 2, s, s); }
      /* reflejo en el hielo: los focos y esferas bajos se ven al revés, estirados y temblando */
      for (const i of idx[2]) {
        const h = py[i] - SUELO; if (h > .62 || h < 0 || ef < 1.1 + uu[i] * 2) continue;
        const spr = luzDe(i, ef, tt), f = 1 - h / .62; proy(px[i], SUELO - h * .7, pz[i]);
        const s = .06 * esc * qp;
        x.globalAlpha = .3 * f * f * pulso * (.6 + .4 * Math.sin(tt * (2.2 + r1[i] * 3.5) + r2[i] * TAU));
        x.drawImage(spr, qx - s / 2 + Math.sin(tt * 2.4 + i) * 1.3, qy - s, s, s * 2);
      }
      for (const i of idx[3]) {
        const h = py[i] - SUELO; if (h > .7 || h < 0 || ef < 1.2 + uu[i] * 1.5) continue;
        const f = 1 - h / .7; proy(px[i], SUELO - h * .7, pz[i]);
        const s = tam[i] * 3.4 * esc * qp;
        x.globalAlpha = .26 * f * f; x.drawImage(SPL[tono[i] === 0 ? 1 : 0], qx - s / 2 + Math.sin(tt * 2 + i) * 1.3, qy - s * .8, s, s * 1.6);
      }
      /* equipos lentos: si se cae de ~29 fps un rato, las ramas se dibujan con menos trazos */
      const ah = performance.now(), paso = ah - ult; ult = ah;
      if (paso < 500 && !ligero) { lento = clamp(lento + (paso > 34 ? 1 : -1), 0, 90); if (lento >= 90) ligero = true; }
      x.globalCompositeOperation = "source-over"; x.globalAlpha = 1; x.lineCap = "butt"; x.lineJoin = "round";
      /* regalos: sombra, y primero los que quedan detrás del tronco */
      proy(0, SUELO + .08, 0); const p0 = qp;
      regOrd.length = 0;
      for (let k = 0; k < NR; k++) { const g = REG[k]; proyRegalo(g, sale((ef - 2.2 - k * .16) / .5)); if (g.pop > 0) regOrd.push(g); }
      regOrd.sort((a, b) => a.p - b.p);
      x.fillStyle = "rgba(0,0,0,.42)";
      for (const g of regOrd) { proy(g.x, SUELO, g.z); const r = (g.w + g.d) * .85 * esc * qp * g.pop; x.beginPath(); x.ellipse(qx, qy, r, r * (Math.abs(sp) + .13), 0, 0, TAU); x.fill(); }
      /* tronco */
      x.strokeStyle = "#4a2f1b"; x.lineWidth = 2.4 * zc; x.beginPath();
      for (const i of idx[1]) { const l = ny[i] * cp * esc * sd[i]; x.moveTo(sx[i], sy[i]); x.lineTo(sx[i], sy[i] - l); }
      x.stroke();
      for (const g of regOrd) if (g.p < p0) pintaRegalo(g);
      /* esferas: primero las de atrás */
      orden.length = 0; for (const i of idx[3]) orden.push(i); orden.sort((a, b) => sd[a] - sd[b]);
      const pintaEsfera = (i, alfa) => {
        const pop = sale((ef - .7 - uu[i] * 1.5) / .5); if (pop <= 0) return;
        const d = tam[i] * 2 * esc * sd[i] * pop;
        x.globalAlpha = alfa; x.drawImage(bola(tono[i]), sx[i] - d / 2, sy[i] - d * .12, d, d * 104 / 96);
      };
      for (const i of orden) if (sd[i] < .985) pintaEsfera(i, .5);
      /* agujas: tres capas de profundidad, más oscuras al fondo; algunas puntas van nevadas. Al entrar, el pino se abre de abajo hacia arriba */
      for (const c of cap) c.length = 0;
      for (const i of idx[0]) { const p = sd[i], capa = p < .95 ? 0 : p < 1.035 ? 1 : 2; cap[tono[i] === 6 ? (capa ? 19 : 18) : capa * 6 + Math.max(0, tono[i] + capa - 1)].push(i); }
      const crece = ef < 3.2;
      for (const n of ORDCAP) {
        const q = cap[n]; if (!q.length) continue;
        const simple = n < 6 || n === 18 || (ligero && n < 12);
        x.globalAlpha = 1; x.strokeStyle = n < 18 ? VERDES[n % 6] : n === 18 ? "#74879f" : "#d3e2f6"; x.lineWidth = (movil ? 1.05 : 1.3) * zc * (n >= 12 ? 1.12 : 1); x.beginPath();
        for (let m = 0; m < q.length; m++) {
          const i = q[m], p = sd[i] * (crece ? clamp(ef * 1.5 - (by[i] - PIE) * 1.1, 0, 1) : 1), X1 = nx[i] * ca + nz[i] * sa, Z1 = -nx[i] * sa + nz[i] * ca, Y2 = ny[i] * cp + Z1 * sp;
          const dx = X1 * esc * p, dy = -Y2 * esc * p, mx = sx[i] + dx * .3, my = sy[i] + dy * .3;
          x.moveTo(sx[i], sy[i]); x.lineTo(sx[i] + dx, sy[i] + dy);
          if (simple) continue;
          x.moveTo(mx, my); x.lineTo(mx + dx * .5 - dy * .34, my + dy * .5 + dx * .34);
          x.moveTo(mx, my); x.lineTo(mx + dx * .5 + dy * .34, my + dy * .5 - dx * .34);
        }
        x.stroke();
      }
      /* luces de la guirnalda: se encienden en espiral, parpadean y cambian de programa */
      x.globalCompositeOperation = "lighter";
      for (const i of idx[2]) {
        const on = clamp((ef - 1.1 - uu[i] * 2) / .25, 0, 1); if (on <= 0) continue;
        const spr = luzDe(i, ef, tt), cara = clamp((sd[i] - .93) / .12, .12, 1), tw = (.55 + .45 * Math.sin(tt * (2.2 + r1[i] * 3.5) + r2[i] * TAU)) * pulso;
        const s = (.05 + .035 * tw) * esc * sd[i];
        x.globalAlpha = on * cara * (.55 + .45 * tw); x.drawImage(spr, sx[i] - s / 2, sy[i] - s / 2, s, s);
      }
      x.fillStyle = "#fff6dc"; x.globalAlpha = .9; x.beginPath();
      for (const i of idx[2]) { if (ef < 1.1 + uu[i] * 2 || sd[i] < .97) continue; const s = 1.7 * sd[i] * zc; x.rect(sx[i] - s / 2, sy[i] - s / 2, s, s); }
      x.fill();
      /* regalos y esferas de adelante, con destellos que brincan de una esfera a otra */
      x.globalCompositeOperation = "source-over";
      for (const i of orden) if (sd[i] >= .985) pintaEsfera(i, 1);
      for (const g of regOrd) if (g.p >= p0) pintaRegalo(g);
      x.lineJoin = "miter";
      x.globalCompositeOperation = "lighter";
      for (const i of orden) {
        if (sd[i] < .985 || ef < 2.4 + uu[i] * 1.5) continue;
        const g = Math.pow(Math.max(0, Math.sin(tt * 1.7 + i * 2.3)), 14); if (g < .06) continue;
        const d = tam[i] * 2 * esc * sd[i], s = d * 1.9 * g;
        x.globalAlpha = g; x.drawImage(ch, sx[i] - d * .156 - s / 2, sy[i] + d * .265 - s / 2, s, s);
      }
      /* polvo dorado y nieve */
      x.globalAlpha = 1;
      const verPolvo = clamp(ef - 1, 0, 1);
      x.fillStyle = "#ffd98a"; x.globalAlpha = .8 * verPolvo; x.beginPath();
      for (const i of idx[4]) { if (i % 4 === 0) continue; const s = (1 + r3[i] * 1.4) * sd[i] * zc; x.rect(sx[i] - s / 2, sy[i] - s / 2, s, s); }
      x.fill();
      for (const i of idx[4]) { if (i % 4) continue; const tw = .5 + .5 * Math.sin(tt * 5 + r1[i] * 40), s = (.025 + .03 * tw) * esc * sd[i]; x.globalAlpha = (.35 + .65 * tw) * verPolvo; x.drawImage(oro, sx[i] - s / 2, sy[i] - s / 2, s, s); }
      x.fillStyle = "#ffffff"; x.globalAlpha = .7; x.beginPath();
      const copo = brillo("255,255,255");
      for (const i of idx[5]) {
        if (r1[i] > .72 || sd[i] <= 0) continue;
        const s = (.9 + r1[i] * 1.6) * sd[i] * zc; x.moveTo(sx[i] + s, sy[i]); x.arc(sx[i], sy[i], s * .6, 0, TAU);
      }
      x.fill();
      for (const i of idx[5]) { if (r1[i] <= .72) continue; const s = (5 + r1[i] * 7) * sd[i] * zc; x.globalAlpha = .55; x.drawImage(copo, sx[i] - s / 2, sy[i] - s / 2, s, s); }
      /* estrella: llega al final con un destello y una onda de luz */
      const e0 = idx[7][0], pe = sale((ef - 3.3) / .6);
      if (pe > 0) {
        if (!estrellaLista) { estrellaLista = true; destello = Math.max(destello, .28); }
        const R = .125 * esc * sd[e0] * pe, ex0 = sx[e0], ey0 = sy[e0], late = .8 + .2 * Math.sin(tt * 2.4), vaiven = Math.cos(.55 * Math.sin(tt * 1.6)), gE = .1 * Math.sin(tt * 1.6);
        x.globalAlpha = .55 * late; x.drawImage(oro, ex0 - R * 4.2, ey0 - R * 4.2, R * 8.4, R * 8.4);
        x.globalAlpha = .5 * late; x.drawImage(oro, ex0 - R * 8, ey0 - R * .5, R * 16, R);
        x.strokeStyle = "#ffe9a8"; x.lineWidth = 1; x.globalAlpha = .5 * late; x.beginPath();
        for (let k = 0; k < 4; k++) { const a = tt * .25 + k * Math.PI / 4, l = R * (k % 2 ? 2.1 : 3.2) * late; x.moveTo(ex0 - Math.cos(a) * l, ey0 - Math.sin(a) * l); x.lineTo(ex0 + Math.cos(a) * l, ey0 + Math.sin(a) * l); }
        x.stroke();
        const on = ef - 3.5;
        if (on > 0 && on < 1.4) { x.globalAlpha = .55 * (1 - on / 1.4); x.lineWidth = 2.2 * zc; x.beginPath(); x.arc(ex0, ey0, R * (1 + on * 10), 0, TAU); x.stroke(); }
        /* estrella facetada: cada punta con una cara clara y otra oscura */
        x.globalCompositeOperation = "source-over"; x.globalAlpha = 1;
        for (let k = 0; k < 10; k++) {
          const a1 = gE - Math.PI / 2 + k * Math.PI / 5, a2 = a1 + Math.PI / 5, ra = k % 2 ? R * .42 : R, rb = k % 2 ? R : R * .42;
          x.fillStyle = k % 2 ? "#ffe07a" : "#e8950e"; x.beginPath(); x.moveTo(ex0, ey0);
          x.lineTo(ex0 + Math.cos(a1) * ra * vaiven, ey0 + Math.sin(a1) * ra); x.lineTo(ex0 + Math.cos(a2) * rb * vaiven, ey0 + Math.sin(a2) * rb); x.closePath(); x.fill();
        }
        x.strokeStyle = "rgba(255,246,200,.75)"; x.lineWidth = 1; estrella(ex0, ey0, R, gE, vaiven); x.stroke();
        x.globalCompositeOperation = "lighter"; x.globalAlpha = .75 * late;
        x.drawImage(ch, ex0 - R * 2.6, ey0 - R * 2.6, R * 5.2, R * 5.2);
      } else estrellaLista = false;
      x.globalCompositeOperation = "source-over"; x.globalAlpha = 1;
    }

    /* con un color elegido: el mismo pino en holograma, encima de las partículas */
    function tinte(ca, sa, cp, sp, esc, tt, ef) {
      const b = brillo(TINTE); x.globalCompositeOperation = "lighter";
      fija(ca, sa, cp, sp, esc);
      /* regalos en alambre */
      x.strokeStyle = TH; x.lineWidth = 1; x.globalAlpha = .7; x.beginPath();
      for (let k = 0; k < NR; k++) {
        const g = REG[k], P = g.P; proyRegalo(g, clamp((ef - 2.2 - k * .16) / .5, 0, 1)); if (g.pop <= 0) continue;
        for (const c of CARAS) { x.moveTo(P[c[0] * 3], P[c[0] * 3 + 1]); for (let j = 1; j < 4; j++) x.lineTo(P[c[j] * 3], P[c[j] * 3 + 1]); x.closePath(); }
      }
      x.stroke();
      for (const i of idx[3]) { const d = tam[i] * 4.5 * esc * sd[i] * clamp((ef - .7 - uu[i] * 1.5) / .5, 0, 1); if (d <= 0) continue; x.globalAlpha = clamp((sd[i] - .9) / .15, .15, .8); x.drawImage(b, sx[i] - d / 2, sy[i] - d / 2, d, d); }
      for (const i of idx[2]) { const tw = .5 + .5 * Math.sin(tt * (2.2 + r1[i] * 3.5) + r2[i] * TAU), s = .05 * esc * sd[i]; x.globalAlpha = tw * clamp((ef - 1.1 - uu[i] * 2) / .25, 0, 1) * .8; x.drawImage(b, sx[i] - s / 2, sy[i] - s / 2, s, s); }
      const e0 = idx[7][0], pe = clamp((ef - 3.3) / .6, 0, 1);
      if (pe > 0) {
        const R = .125 * esc * sd[e0] * pe; x.globalAlpha = .6; x.drawImage(b, sx[e0] - R * 4, sy[e0] - R * 4, R * 8, R * 8);
        x.globalAlpha = 1; x.strokeStyle = TH; x.lineWidth = 1.4; estrella(sx[e0], sy[e0], R, .1 * Math.sin(tt * 1.6), Math.cos(.55 * Math.sin(tt * 1.6))); x.stroke();
      }
      x.globalCompositeOperation = "source-over"; x.globalAlpha = 1;
    }
    return { forma, dibujar, tinte };
  })();
  FORMAS.pino = PINO.forma;

  /* ---------- arranque ---------- */
  ajustar();
  let espera;
  addEventListener("resize", () => { clearTimeout(espera); espera = setTimeout(ajustar, 120); });
  cv.classList.add("listo");
  if (quieto) {
    FORMAS.galaxia(0); for (let i = 0; i < N; i++) { px[i] = tx[i]; py[i] = ty[i]; pz[i] = tz[i]; }
    cam.pitch = .55; const dibujaQuieto = () => { for (let k = 0; k < 3; k++) cuadro(0); }; dibujaQuieto();
    addEventListener("resize", () => setTimeout(dibujaQuieto, 200));
    return;
  }
  /* entra como explosión desde el centro */
  for (let i = 0; i < N; i++) { px[i] = (r1[i] - .5) * .05; py[i] = (r2[i] - .5) * .05; pz[i] = (r3[i] - .5) * .05; }
  const pista = document.getElementById("pista");
  if (pista) setTimeout(() => pista.classList.add("ver"), 1800), setTimeout(() => pista.classList.remove("ver"), 7500);
  let ultimo = performance.now();
  const bucle = (ahora) => {
    const dt = Math.min(.04, Math.max(0, (ahora - ultimo) / 1000)); ultimo = ahora;
    if (!document.hidden) cuadro(dt);
    requestAnimationFrame(bucle);
  };
  requestAnimationFrame(bucle);
})();
