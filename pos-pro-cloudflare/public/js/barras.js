// barras.js — Generador de códigos de barras en SVG (EAN-13, EAN-8 y Code 128).
// Sin dependencias, sin red y sin eval (compatible con CSP estricta).
//
// Uso:
//   import { svgBarras } from './barras.js';
//   contenedor.innerHTML = svgBarras('7501055300075');

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

// Escapa texto para insertarlo de forma segura dentro del SVG.
function escaparXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Redondea a 2 decimales para que el SVG sea compacto.
function num(n) {
  return Math.round(n * 100) / 100;
}

// ---------------------------------------------------------------------------
// EAN-13 / EAN-8
// ---------------------------------------------------------------------------

// Patrones del lado izquierdo con paridad impar (conjunto "L").
const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011',
  '0110001', '0101111', '0111011', '0110111', '0001011'];
// Patrones del lado derecho (conjunto "R") = complemento de L.
const EAN_R = EAN_L.map((p) => p.replace(/./g, (c) => (c === '0' ? '1' : '0')));
// Patrones con paridad par (conjunto "G") = R invertido.
const EAN_G = EAN_R.map((p) => p.split('').reverse().join(''));
// Paridad de los 6 dígitos izquierdos según el primer dígito del EAN-13.
const EAN_PARIDAD = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG',
  'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

// Calcula el dígito verificador estándar GS1 para una cadena de dígitos
// (sin el verificador). Sirve para EAN-13 (12 dígitos) y EAN-8 (7 dígitos).
function digitoGs1(digitos) {
  let suma = 0;
  // Desde la derecha: pesos 3, 1, 3, 1...
  for (let i = digitos.length - 1, peso = 3; i >= 0; i--, peso = 4 - peso) {
    suma += (digitos.charCodeAt(i) - 48) * peso;
  }
  return (10 - (suma % 10)) % 10;
}

// Devuelve el dígito verificador (número 0–9) de un EAN-13 a partir de sus 12 primeros dígitos.
export function digitoEan13(doce) {
  const s = String(doce);
  if (!/^\d{12}$/.test(s)) throw new Error('Se requieren exactamente 12 dígitos para calcular el verificador EAN-13');
  return digitoGs1(s);
}

// Indica si la cadena es un EAN-13 de 13 dígitos con verificador correcto.
export function esEan13Valido(s) {
  const t = String(s == null ? '' : s);
  return /^\d{13}$/.test(t) && digitoGs1(t.slice(0, 12)) === t.charCodeAt(12) - 48;
}

// Indica si la cadena es un EAN-8 de 8 dígitos con verificador correcto.
function esEan8Valido(s) {
  return /^\d{8}$/.test(s) && digitoGs1(s.slice(0, 7)) === s.charCodeAt(7) - 48;
}

// Genera la secuencia de 95 módulos ('1' = barra) de un EAN-13 completo.
export function modulosEan13(codigo) {
  const s = String(codigo);
  if (!esEan13Valido(s)) throw new Error('EAN-13 inválido');
  const paridad = EAN_PARIDAD[s.charCodeAt(0) - 48];
  let m = '101';
  for (let i = 1; i <= 6; i++) {
    const d = s.charCodeAt(i) - 48;
    m += paridad[i - 1] === 'L' ? EAN_L[d] : EAN_G[d];
  }
  m += '01010';
  for (let i = 7; i <= 12; i++) m += EAN_R[s.charCodeAt(i) - 48];
  m += '101';
  return m;
}

// Genera la secuencia de 67 módulos de un EAN-8 completo.
function modulosEan8(s) {
  let m = '101';
  for (let i = 0; i < 4; i++) m += EAN_L[s.charCodeAt(i) - 48];
  m += '01010';
  for (let i = 4; i < 8; i++) m += EAN_R[s.charCodeAt(i) - 48];
  m += '101';
  return m;
}

// Convierte una cadena de módulos en rectángulos SVG. `esGuarda(i)` indica si el
// módulo i pertenece a una barra de guarda (se dibuja más larga).
function rectsDeModulos(mods, x0, y0, modulo, alto, altoGuarda, esGuarda) {
  let out = '';
  let i = 0;
  while (i < mods.length) {
    if (mods[i] !== '1') { i++; continue; }
    let j = i;
    while (j < mods.length && mods[j] === '1') j++;
    const h = esGuarda(i) ? altoGuarda : alto;
    out += `<rect x="${num(x0 + i * modulo)}" y="${num(y0)}" width="${num((j - i) * modulo)}" height="${num(h)}"/>`;
    i = j;
  }
  return out;
}

// Arma el SVG final con fondo blanco.
function envolverSvg(ancho, alto, cuerpo) {
  const w = num(ancho);
  const h = num(alto);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}px" height="${h}px" shape-rendering="crispEdges">` +
    `<rect x="0" y="0" width="${w}" height="${h}" fill="#fff"/>` +
    `<g fill="#000">${cuerpo}</g></svg>`;
}

function textoSvg(x, y, tam, contenido, ancla = 'middle') {
  return `<text x="${num(x)}" y="${num(y)}" font-family="monospace" font-size="${num(tam)}" text-anchor="${ancla}" shape-rendering="auto">${escaparXml(contenido)}</text>`;
}

// SVG para EAN-13 (s ya validado, 13 dígitos).
function svgEan13(s, alto, modulo, texto) {
  const mods = modulosEan13(s);
  const zonaIzq = 11 * modulo; // zona de silencio izquierda (aloja el primer dígito)
  const zonaDer = 7 * modulo;
  const margenSup = 2 * modulo;
  const tamFuente = 9 * modulo;
  const extraGuarda = texto ? 5 * modulo : 0;
  const altoTotal = margenSup + alto + (texto ? tamFuente + 2 * modulo : extraGuarda + 2 * modulo);
  // Guardas: inicio (0–2), centro (45–49) y fin (92–94).
  const esGuarda = (i) => i < 3 || (i >= 45 && i < 50) || i >= 92;
  let cuerpo = rectsDeModulos(mods, zonaIzq, margenSup, modulo, alto, alto + extraGuarda, esGuarda);
  if (texto) {
    const yTexto = margenSup + alto + tamFuente * 0.85;
    // Primer dígito fuera de las barras, a la izquierda.
    cuerpo += textoSvg(zonaIzq - 2 * modulo, yTexto, tamFuente, s[0], 'end');
    // Seis dígitos izquierdos centrados en los módulos 3–44 y seis derechos en 50–91.
    cuerpo += textoSvg(zonaIzq + 24 * modulo, yTexto, tamFuente, s.slice(1, 7));
    cuerpo += textoSvg(zonaIzq + 71 * modulo, yTexto, tamFuente, s.slice(7));
  }
  return envolverSvg(zonaIzq + 95 * modulo + zonaDer, altoTotal, cuerpo);
}

// SVG para EAN-8 (s ya validado, 8 dígitos).
function svgEan8(s, alto, modulo, texto) {
  const mods = modulosEan8(s);
  const zona = 7 * modulo;
  const margenSup = 2 * modulo;
  const tamFuente = 9 * modulo;
  const extraGuarda = texto ? 5 * modulo : 0;
  const altoTotal = margenSup + alto + (texto ? tamFuente + 2 * modulo : extraGuarda + 2 * modulo);
  // Guardas: inicio (0–2), centro (31–35) y fin (64–66).
  const esGuarda = (i) => i < 3 || (i >= 31 && i < 36) || i >= 64;
  let cuerpo = rectsDeModulos(mods, zona, margenSup, modulo, alto, alto + extraGuarda, esGuarda);
  if (texto) {
    const yTexto = margenSup + alto + tamFuente * 0.85;
    cuerpo += textoSvg(zona + 17 * modulo, yTexto, tamFuente, s.slice(0, 4));
    cuerpo += textoSvg(zona + 50 * modulo, yTexto, tamFuente, s.slice(4));
  }
  return envolverSvg(zona + 67 * modulo + zona, altoTotal, cuerpo);
}

// ---------------------------------------------------------------------------
// Code 128
// ---------------------------------------------------------------------------

// Anchos (barra, espacio, barra, ...) de los 107 símbolos de Code 128.
// Índices 103–105 = Start A/B/C, 106 = Stop (7 elementos).
const C128 = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const START_B = 104;
const START_C = 105;
const CODE_B = 100; // cambio a set B (desde C)
const CODE_C = 99; // cambio a set C (desde B)
const STOP = 106;

// Longitud de la racha de dígitos que empieza en i.
function rachaDigitos(s, i) {
  let j = i;
  while (j < s.length && s.charCodeAt(j) >= 48 && s.charCodeAt(j) <= 57) j++;
  return j - i;
}

// Convierte el texto a la lista de valores Code 128 (incluye start y checksum, sin stop).
// Usa set B para ASCII imprimible y cambia a set C en rachas largas de dígitos.
export function valoresCode128(texto) {
  const s = String(texto);
  if (!s.length) throw new Error('El código está vacío');
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 32 || c > 126) {
      throw new Error(`Carácter no válido para Code 128 en la posición ${i + 1}: "${s[i]}" (solo ASCII imprimible)`);
    }
  }
  const vals = [];
  let set = null;
  let i = 0;
  while (i < s.length) {
    const racha = rachaDigitos(s, i);
    const alInicio = i === 0;
    const alFinal = i + racha === s.length;
    // Umbral para que convenga el set C: 4 dígitos al inicio/fin o toda la cadena, 6 en medio.
    const usarC = racha >= 2 && (
      (alInicio && alFinal && racha % 2 === 0) ||
      ((alInicio || alFinal) && racha >= 4) ||
      racha >= 6);
    if (usarC && set !== 'C') {
      // Si la racha es impar y no estamos al inicio, el primer dígito va en B.
      if (racha % 2 === 1 && !alInicio) {
        if (set === null) { vals.push(START_B); set = 'B'; }
        vals.push(s.charCodeAt(i) - 32);
        i++;
      }
      if (set === null) vals.push(START_C); else vals.push(CODE_C);
      set = 'C';
      const pares = Math.floor(rachaDigitos(s, i) / 2);
      for (let k = 0; k < pares; k++) {
        vals.push(Number(s.substr(i, 2)));
        i += 2;
      }
      continue;
    }
    if (set === null) { vals.push(START_B); set = 'B'; } else if (set === 'C') { vals.push(CODE_B); set = 'B'; }
    vals.push(s.charCodeAt(i) - 32);
    i++;
  }
  // Checksum: start + suma(posición * valor) módulo 103.
  let suma = vals[0];
  for (let k = 1; k < vals.length; k++) suma += k * vals[k];
  vals.push(suma % 103);
  return vals;
}

// SVG para Code 128.
function svgCode128(s, alto, modulo, texto) {
  const vals = valoresCode128(s);
  vals.push(STOP);
  const zona = 10 * modulo; // zona de silencio de 10 módulos a cada lado
  const margenSup = 2 * modulo;
  const tamFuente = Math.max(10, 7 * modulo);
  let x = zona;
  let cuerpo = '';
  for (const v of vals) {
    const anchos = C128[v];
    for (let k = 0; k < anchos.length; k++) {
      const w = (anchos.charCodeAt(k) - 48) * modulo;
      if (k % 2 === 0) cuerpo += `<rect x="${num(x)}" y="${num(margenSup)}" width="${num(w)}" height="${num(alto)}"/>`;
      x += w;
    }
  }
  const ancho = x + zona;
  let altoTotal = margenSup + alto + 2 * modulo;
  if (texto) {
    cuerpo += textoSvg(ancho / 2, margenSup + alto + tamFuente, tamFuente, s);
    altoTotal = margenSup + alto + tamFuente * 1.3;
  }
  return envolverSvg(ancho, altoTotal, cuerpo);
}

// ---------------------------------------------------------------------------
// API principal
// ---------------------------------------------------------------------------

// Devuelve un SVG (string) con el código de barras.
// - 13 dígitos con verificador válido → EAN-13
// - 12 dígitos → se calcula el verificador y se genera EAN-13
// - 8 dígitos con verificador válido → EAN-8
// - Cualquier otro texto ASCII imprimible → Code 128
export function svgBarras(codigo, { alto = 50, modulo = 2, texto = true } = {}) {
  const s = codigo == null ? '' : String(codigo).trim();
  if (!s) throw new Error('El código está vacío');
  alto = Number(alto) > 0 ? Number(alto) : 50;
  modulo = Number(modulo) > 0 ? Number(modulo) : 2;
  if (esEan13Valido(s)) return svgEan13(s, alto, modulo, texto);
  if (/^\d{12}$/.test(s)) return svgEan13(s + digitoGs1(s), alto, modulo, texto);
  if (esEan8Valido(s)) return svgEan8(s, alto, modulo, texto);
  return svgCode128(s, alto, modulo, texto);
}
