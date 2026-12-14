// qr.js — Codificador de códigos QR en SVG.
// Implementación propia, sin dependencias, sin red y sin eval (compatible con CSP estricta).
// Modo byte (UTF-8), nivel de corrección M, versiones 1–40 (hasta 2331 bytes),
// Reed–Solomon sobre GF(256), intercalado de bloques y selección de la mejor máscara.
//
// Uso:
//   import { svgQr } from './qr.js';
//   contenedor.innerHTML = svgQr('https://ejemplo.com/t/abc');

// ---------------------------------------------------------------------------
// Tablas para el nivel de corrección M (índice = versión; el 0 no se usa)
// ---------------------------------------------------------------------------

// Codewords de corrección por bloque.
const ECC_POR_BLOQUE = [-1,
  10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26,
  26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28];
// Número de bloques de corrección.
const NUM_BLOQUES = [-1,
  1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16,
  17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];

const VERSION_MAX = 40;
const BITS_FORMATO_M = 0; // indicador de nivel M en la información de formato

// ---------------------------------------------------------------------------
// Aritmética en GF(256) y Reed–Solomon
// ---------------------------------------------------------------------------

// Multiplicación en GF(2^8) con polinomio reductor x^8 + x^4 + x^3 + x^2 + 1 (0x11D).
function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

// Polinomio generador de grado `grado` (coeficientes de mayor a menor, sin el líder 1).
function divisorRS(grado) {
  const res = new Array(grado).fill(0);
  res[grado - 1] = 1;
  let raiz = 1;
  for (let i = 0; i < grado; i++) {
    for (let j = 0; j < res.length; j++) {
      res[j] = gfMul(res[j], raiz);
      if (j + 1 < res.length) res[j] ^= res[j + 1];
    }
    raiz = gfMul(raiz, 0x02);
  }
  return res;
}

// Residuo de dividir los datos entre el generador = codewords de corrección.
function residuoRS(datos, divisor) {
  const res = new Array(divisor.length).fill(0);
  for (const b of datos) {
    const factor = b ^ res.shift();
    res.push(0);
    for (let i = 0; i < res.length; i++) res[i] ^= gfMul(divisor[i], factor);
  }
  return res;
}

// ---------------------------------------------------------------------------
// Capacidades por versión
// ---------------------------------------------------------------------------

// Módulos disponibles para datos + corrección (excluye patrones de función).
function modulosDatosCrudos(ver) {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const nAlin = Math.floor(ver / 7) + 2;
    r -= (25 * nAlin - 10) * nAlin - 55;
    if (ver >= 7) r -= 36;
  }
  return r;
}

// Codewords de datos (sin corrección) para la versión dada en nivel M.
function codewordsDatos(ver) {
  return Math.floor(modulosDatosCrudos(ver) / 8) - ECC_POR_BLOQUE[ver] * NUM_BLOQUES[ver];
}

// Capacidad en bytes (modo byte) de una versión.
function capacidadBytes(ver) {
  const bitsCuenta = ver <= 9 ? 8 : 16;
  return Math.floor((codewordsDatos(ver) * 8 - 4 - bitsCuenta) / 8);
}

// Posiciones de los centros de los patrones de alineación.
function posicionesAlineacion(ver) {
  if (ver === 1) return [];
  const tam = ver * 4 + 17;
  const n = Math.floor(ver / 7) + 2;
  const paso = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
  const res = [6];
  for (let pos = tam - 7; res.length < n; pos -= paso) res.splice(1, 0, pos);
  return res;
}

// ---------------------------------------------------------------------------
// Codificación de datos
// ---------------------------------------------------------------------------

function utf8(texto) {
  if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(texto));
  // Respaldo manual (no debería hacer falta en navegadores modernos).
  const out = [];
  for (const ch of texto) {
    const c = ch.codePointAt(0);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

// Construye la secuencia final de codewords (datos + corrección, intercalados).
function codewordsFinales(bytes, ver) {
  const capacidad = codewordsDatos(ver);
  const bits = [];
  const poner = (valor, n) => { for (let i = n - 1; i >= 0; i--) bits.push((valor >>> i) & 1); };
  poner(0b0100, 4); // modo byte
  poner(bytes.length, ver <= 9 ? 8 : 16);
  for (const b of bytes) poner(b, 8);
  // Terminador (hasta 4 ceros) y relleno a múltiplo de 8.
  poner(0, Math.min(4, capacidad * 8 - bits.length));
  poner(0, (8 - (bits.length % 8)) % 8);
  const datos = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i + k];
    datos.push(b);
  }
  // Bytes de relleno alternados 0xEC / 0x11.
  for (let p = 0xec; datos.length < capacidad; p ^= 0xec ^ 0x11) datos.push(p);

  // División en bloques y cálculo de corrección.
  const nBloques = NUM_BLOQUES[ver];
  const eccLen = ECC_POR_BLOQUE[ver];
  const totalCw = Math.floor(modulosDatosCrudos(ver) / 8);
  const nCortos = nBloques - (totalCw % nBloques);
  const largoCorto = Math.floor(totalCw / nBloques);
  const divisor = divisorRS(eccLen);
  const bloques = [];
  for (let i = 0, k = 0; i < nBloques; i++) {
    const dat = datos.slice(k, k + largoCorto - eccLen + (i < nCortos ? 0 : 1));
    k += dat.length;
    const ecc = residuoRS(dat, divisor);
    if (i < nCortos) dat.push(0); // hueco para alinear con los bloques largos
    bloques.push(dat.concat(ecc));
  }
  // Intercalado: columna por columna, saltando el hueco de los bloques cortos.
  const res = [];
  for (let i = 0; i < bloques[0].length; i++) {
    for (let j = 0; j < bloques.length; j++) {
      if (i !== largoCorto - eccLen || j >= nCortos) res.push(bloques[j][i]);
    }
  }
  return res;
}

// ---------------------------------------------------------------------------
// Construcción de la matriz
// ---------------------------------------------------------------------------

function crearMatriz(ver) {
  const tam = ver * 4 + 17;
  const mod = [];
  const fun = [];
  for (let y = 0; y < tam; y++) {
    mod.push(new Array(tam).fill(false));
    fun.push(new Array(tam).fill(false));
  }
  const poner = (x, y, oscuro) => { mod[y][x] = oscuro; fun[y][x] = true; };

  // Patrones de temporización.
  for (let i = 0; i < tam; i++) {
    poner(6, i, i % 2 === 0);
    poner(i, 6, i % 2 === 0);
  }
  // Patrones de localización (con su separador claro).
  for (const [cx, cy] of [[3, 3], [tam - 4, 3], [3, tam - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && x < tam && y >= 0 && y < tam) poner(x, y, d !== 2 && d !== 4);
      }
    }
  }
  // Patrones de alineación (excepto donde chocan con los localizadores).
  const pos = posicionesAlineacion(ver);
  const n = pos.length;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          poner(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }
  // Reservar zonas de formato (se escriben de verdad al elegir la máscara).
  ponerFormato(mod, fun, tam, 0);
  // Información de versión (v ≥ 7): 6 bits de versión + 12 de BCH.
  if (ver >= 7) {
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const b = ((bits >>> i) & 1) !== 0;
      const a = tam - 11 + (i % 3);
      const c = Math.floor(i / 3);
      poner(a, c, b);
      poner(c, a, b);
    }
  }
  return { tam, mod, fun };
}

// Escribe los 15 bits de formato (nivel M + máscara) en sus dos copias.
function ponerFormato(mod, fun, tam, mascara) {
  const datos = (BITS_FORMATO_M << 3) | mascara;
  let rem = datos;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((datos << 10) | rem) ^ 0x5412;
  const bit = (i) => ((bits >>> i) & 1) !== 0;
  const poner = (x, y, v) => { mod[y][x] = v; fun[y][x] = true; };
  // Primera copia (alrededor del localizador superior izquierdo).
  for (let i = 0; i <= 5; i++) poner(8, i, bit(i));
  poner(8, 7, bit(6));
  poner(8, 8, bit(7));
  poner(7, 8, bit(8));
  for (let i = 9; i < 15; i++) poner(14 - i, 8, bit(i));
  // Segunda copia (repartida entre los otros dos localizadores).
  for (let i = 0; i < 8; i++) poner(tam - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) poner(8, tam - 15 + i, bit(i));
  poner(8, tam - 8, true); // módulo oscuro fijo
}

// Coloca los codewords en zigzag, de abajo hacia arriba, en columnas dobles.
function colocarDatos(mod, fun, tam, cw) {
  let i = 0;
  const totalBits = cw.length * 8;
  for (let der = tam - 1; der >= 1; der -= 2) {
    if (der === 6) der = 5; // saltar la columna de temporización vertical
    const haciaArriba = ((der + 1) & 2) === 0;
    for (let v = 0; v < tam; v++) {
      const y = haciaArriba ? tam - 1 - v : v;
      for (let j = 0; j < 2; j++) {
        const x = der - j;
        if (!fun[y][x] && i < totalBits) {
          mod[y][x] = ((cw[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
          i++;
        }
      }
    }
  }
}

// Condición de cada una de las 8 máscaras.
function condMascara(m, x, y) {
  switch (m) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

// Aplica (o revierte, por ser XOR) una máscara a los módulos de datos.
function aplicarMascara(mod, fun, tam, m) {
  for (let y = 0; y < tam; y++) {
    for (let x = 0; x < tam; x++) {
      if (!fun[y][x] && condMascara(m, x, y)) mod[y][x] = !mod[y][x];
    }
  }
}

// Penalización según las 4 reglas del estándar (ISO/IEC 18004).
function penalizacion(mod, tam) {
  let p = 0;
  // Lee una línea (fila o columna) como arreglo de booleanos.
  const linea = (k, horizontal) => {
    const l = new Array(tam);
    for (let i = 0; i < tam; i++) l[i] = horizontal ? mod[k][i] : mod[i][k];
    return l;
  };
  const patron = [true, false, true, true, true, false, true];
  for (let dir = 0; dir < 2; dir++) {
    for (let k = 0; k < tam; k++) {
      const l = linea(k, dir === 0);
      // Regla 1: rachas de 5 o más módulos del mismo color.
      let racha = 1;
      for (let i = 1; i <= tam; i++) {
        if (i < tam && l[i] === l[i - 1]) {
          racha++;
        } else {
          if (racha >= 5) p += 3 + (racha - 5);
          racha = 1;
        }
      }
      // Regla 3: patrón 1:1:3:1:1 con 4 módulos claros a un lado (fuera = claro).
      const claro = (i) => i < 0 || i >= tam || !l[i];
      for (let i = 0; i + 7 <= tam; i++) {
        let ok = true;
        for (let t = 0; t < 7; t++) if (l[i + t] !== patron[t]) { ok = false; break; }
        if (!ok) continue;
        const antes = claro(i - 1) && claro(i - 2) && claro(i - 3) && claro(i - 4);
        const despues = claro(i + 7) && claro(i + 8) && claro(i + 9) && claro(i + 10);
        if (antes) p += 40;
        if (despues) p += 40;
      }
    }
  }
  // Regla 2: bloques de 2×2 del mismo color.
  for (let y = 0; y < tam - 1; y++) {
    for (let x = 0; x < tam - 1; x++) {
      const c = mod[y][x];
      if (c === mod[y][x + 1] && c === mod[y + 1][x] && c === mod[y + 1][x + 1]) p += 3;
    }
  }
  // Regla 4: proporción de módulos oscuros respecto al 50 %.
  let oscuros = 0;
  for (let y = 0; y < tam; y++) for (let x = 0; x < tam; x++) if (mod[y][x]) oscuros++;
  const total = tam * tam;
  const k = Math.ceil(Math.abs(oscuros * 20 - total * 10) / total) - 1;
  p += Math.max(0, k) * 10;
  return p;
}

// ---------------------------------------------------------------------------
// API pública
// ---------------------------------------------------------------------------

// Devuelve la matriz del QR: arreglo de filas, cada una arreglo de booleanos (true = oscuro).
// No incluye la zona de silencio.
export function matrizQr(texto) {
  const bytes = utf8(String(texto == null ? '' : texto));
  let ver = 1;
  while (ver <= VERSION_MAX && capacidadBytes(ver) < bytes.length) ver++;
  if (ver > VERSION_MAX) {
    throw new Error(`El texto es demasiado largo para un código QR (${bytes.length} bytes; máximo ${capacidadBytes(VERSION_MAX)})`);
  }
  const cw = codewordsFinales(bytes, ver);
  const { tam, mod, fun } = crearMatriz(ver);
  colocarDatos(mod, fun, tam, cw);

  // Probar las 8 máscaras y quedarse con la de menor penalización.
  let mejor = 0;
  let mejorP = Infinity;
  for (let m = 0; m < 8; m++) {
    aplicarMascara(mod, fun, tam, m);
    ponerFormato(mod, fun, tam, m);
    const p = penalizacion(mod, tam);
    if (p < mejorP) { mejorP = p; mejor = m; }
    aplicarMascara(mod, fun, tam, m); // revertir
  }
  aplicarMascara(mod, fun, tam, mejor);
  ponerFormato(mod, fun, tam, mejor);
  return mod;
}

function escaparAtributo(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Devuelve un SVG (string) con el código QR. `tam` es el tamaño en px,
// `margen` la zona de silencio en módulos (el estándar pide 4).
export function svgQr(texto, { tam = 200, margen = 4, oscuro = '#000', claro = '#fff' } = {}) {
  const m = matrizQr(texto);
  const n = m.length;
  const mg = Math.max(0, Math.floor(Number(margen) || 0));
  const lado = n + 2 * mg;
  const px = Number(tam) > 0 ? Number(tam) : 200;
  // Un subtrazo por cada racha horizontal de módulos oscuros.
  let d = '';
  for (let y = 0; y < n; y++) {
    let x = 0;
    while (x < n) {
      if (!m[y][x]) { x++; continue; }
      let f = x;
      while (f < n && m[y][f]) f++;
      d += `M${x + mg} ${y + mg}h${f - x}v1h-${f - x}z`;
      x = f;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${lado} ${lado}" width="${px}px" height="${px}px" shape-rendering="crispEdges">` +
    `<rect x="0" y="0" width="${lado}" height="${lado}" fill="${escaparAtributo(claro)}"/>` +
    `<path d="${d}" fill="${escaparAtributo(oscuro)}"/></svg>`;
}
