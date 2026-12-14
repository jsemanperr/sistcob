// Ilustraciones de billetes y monedas en SVG (dibujo propio y estilizado, no son reproducciones de billetes reales).
// Sin imágenes externas: funciona sin internet y con la CSP estricta.

let sec = 0;
const uid = () => `ad${(sec += 1).toString(36)}`;

/** Colores por billete (inspirados en la familia de colores, no copias). */
const PALETA = {
  20: ['#3fb8ad', '#1d7f76', '#0f544e'],
  50: ['#e46aa0', '#b23574', '#7a1c4d'],
  100: ['#ef6b55', '#b9352a', '#7e1d15'],
  200: ['#73b84f', '#3f8128', '#25561a'],
  500: ['#5a9be0', '#2a64a8', '#163f70'],
  1000: ['#b083c7', '#73498c', '#4a2a5e'],
};
const paletaDe = (v) => PALETA[v] || ['#8aa0b8', '#566b84', '#33445a'];

/** Motivo del medallón por billete: figuras simples (ola, flor, sol, montaña, mariposa, estrella). */
function motivo(v, cx, cy) {
  const blanco = 'rgba(255,255,255,.85)';
  switch (Number(v)) {
    case 20: return `<path d="M${cx - 13} ${cy + 3} q4.5 -7 9 0 t9 0 t9 0" fill="none" stroke="${blanco}" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M${cx - 13} ${cy - 4} q4.5 -7 9 0 t9 0 t9 0" fill="none" stroke="${blanco}" stroke-width="1.6" stroke-linecap="round" opacity=".7"/>`;
    case 50: return [0, 60, 120, 180, 240, 300].map((a) => `<ellipse cx="${cx}" cy="${cy - 7}" rx="3.6" ry="7" fill="${blanco}" opacity=".8" transform="rotate(${a} ${cx} ${cy})"/>`).join('')
      + `<circle cx="${cx}" cy="${cy}" r="3.4" fill="#fff"/>`;
    case 100: return `<circle cx="${cx}" cy="${cy}" r="6.5" fill="${blanco}"/>${Array.from({ length: 12 }, (_, i) => {
      const a = (i * Math.PI) / 6;
      return `<line x1="${(cx + Math.cos(a) * 9).toFixed(1)}" y1="${(cy + Math.sin(a) * 9).toFixed(1)}" x2="${(cx + Math.cos(a) * 14).toFixed(1)}" y2="${(cy + Math.sin(a) * 14).toFixed(1)}" stroke="${blanco}" stroke-width="2" stroke-linecap="round"/>`;
    }).join('')}`;
    case 200: return `<path d="M${cx - 15} ${cy + 9} L${cx - 5} ${cy - 8} L${cx + 1} ${cy + 1} L${cx + 6} ${cy - 5} L${cx + 15} ${cy + 9} Z" fill="${blanco}"/>
      <path d="M${cx - 7} ${cy - 4.5} L${cx - 5} ${cy - 8} L${cx - 3} ${cy - 4.5} Z" fill="rgba(0,0,0,.18)"/>`;
    case 500: return `<path d="M${cx} ${cy} C${cx - 4} ${cy - 13} ${cx - 16} ${cy - 10} ${cx - 12} ${cy - 1} C${cx - 16} ${cy + 7} ${cx - 5} ${cy + 11} ${cx} ${cy + 2}
      C${cx + 5} ${cy + 11} ${cx + 16} ${cy + 7} ${cx + 12} ${cy - 1} C${cx + 16} ${cy - 10} ${cx + 4} ${cy - 13} ${cx} ${cy} Z" fill="${blanco}"/>
      <line x1="${cx}" y1="${cy - 6}" x2="${cx}" y2="${cy + 6}" stroke="rgba(0,0,0,.25)" stroke-width="1.4"/>`;
    default: {
      const pts = Array.from({ length: 10 }, (_, i) => {
        const r = i % 2 ? 6 : 14;
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        return `${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`;
      }).join(' ');
      return `<polygon points="${pts}" fill="${blanco}"/>`;
    }
  }
}

/** Billete estilizado (proporción 2.1 : 1). */
export function svgBillete(v, { clase = '' } = {}) {
  const [c1, c2, c3] = paletaDe(v);
  const id = uid();
  const num = Number(v).toLocaleString('es-MX');
  const ondas = Array.from({ length: 7 }, (_, i) => {
    const y = 10 + i * 9;
    return `<path d="M0 ${y} C 26 ${y - 7}, 52 ${y + 7}, 80 ${y} S 134 ${y - 7}, 160 ${y}" fill="none" stroke="#fff" stroke-opacity="${i % 2 ? 0.1 : 0.16}" stroke-width="1"/>`;
  }).join('');
  return `<svg class="arte-billete ${clase}" viewBox="0 0 160 76" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="${id}f" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset=".55" stop-color="${c2}"/><stop offset="1" stop-color="${c3}"/></linearGradient>
      <linearGradient id="${id}t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset=".5" stop-color="#ffe9a8" stop-opacity=".4"/><stop offset="1" stop-color="#a8f0ff" stop-opacity=".7"/></linearGradient>
      <linearGradient id="${id}b" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
      <clipPath id="${id}c"><rect width="160" height="76" rx="7"/></clipPath>
    </defs>
    <g clip-path="url(#${id}c)">
      <rect width="160" height="76" fill="url(#${id}f)"/>
      ${ondas}
      <circle cx="40" cy="38" r="27" fill="#fff" fill-opacity=".12" stroke="#fff" stroke-opacity=".45" stroke-width="1.2"/>
      <circle cx="40" cy="38" r="21" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="1" stroke-dasharray="1.5 2.5"/>
      ${motivo(v, 40, 38)}
      <rect x="104" y="0" width="7" height="76" fill="url(#${id}t)" opacity=".85"/>
      <rect x="0" y="62" width="160" height="14" fill="#000" fill-opacity=".14"/>
      <text x="8" y="72.5" class="t-chico" fill="#fff" fill-opacity=".85">PESOS</text>
      <text x="152" y="15" text-anchor="end" class="t-chico" fill="#fff" fill-opacity=".9">${num}</text>
      <text x="153" y="57" text-anchor="end" class="t-grande" fill="#fff" stroke="${c3}" stroke-width="2.4" paint-order="stroke">$${num}</text>
      <rect class="brillo" x="-60" y="-10" width="40" height="96" fill="url(#${id}b)" transform="skewX(-18)"/>
    </g>
    <rect x=".6" y=".6" width="158.8" height="74.8" rx="6.6" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="1.2"/>
  </svg>`;
}

const METALES = {
  oro: ['#fff6cf', '#e6c45e', '#a7832a', '#6f561a'],
  acero: ['#ffffff', '#cfd4da', '#8c939b', '#5b6168'],
  cobre: ['#ffe2c7', '#d99a64', '#9a5a2e', '#5f3519'],
};

/** Moneda estilizada: $10 y $20 bimetálicas, $5/$2/$1 de acero, centavos dorados. */
export function svgMoneda(v, { clase = '' } = {}) {
  const val = Number(v);
  const bimetal = val === 10 || val === 20;
  const exterior = val === 20 ? METALES.oro : bimetal ? METALES.acero : val < 1 ? METALES.oro : METALES.acero;
  const centro = val === 20 ? METALES.acero : METALES.oro;
  const id = uid();
  const texto = val < 1 ? `${Math.round(val * 100)}¢` : `$${val}`;
  const tam = texto.length > 3 ? 24 : 28;
  const grad = (nombre, m) => `<radialGradient id="${id}${nombre}" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="${m[0]}"/><stop offset=".45" stop-color="${m[1]}"/><stop offset=".85" stop-color="${m[2]}"/><stop offset="1" stop-color="${m[3]}"/></radialGradient>`;
  const tinta = bimetal ? '#4a3a12' : exterior === METALES.oro ? '#5a4412' : '#2f343a';
  return `<svg class="arte-moneda ${clase}" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
    <defs>${grad('e', exterior)}${grad('i', centro)}
      <linearGradient id="${id}b" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".7"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
      <clipPath id="${id}c"><circle cx="50" cy="50" r="48"/></clipPath></defs>
    <circle cx="50" cy="51.5" r="48" fill="rgba(0,0,0,.25)"/>
    <circle cx="50" cy="50" r="48" fill="url(#${id}e)"/>
    <circle cx="50" cy="50" r="45.5" fill="none" stroke="${exterior[3]}" stroke-opacity=".5" stroke-width="3" stroke-dasharray="1.2 1.8"/>
    <circle cx="50" cy="50" r="41" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="1"/>
    ${bimetal ? `<circle cx="50" cy="50" r="30" fill="url(#${id}i)" stroke="${centro[3]}" stroke-opacity=".5" stroke-width="1.2"/>` : ''}
    <circle cx="50" cy="50" r="${bimetal ? 25 : 35}" fill="none" stroke="${tinta}" stroke-opacity=".22" stroke-width="1" stroke-dasharray="1 3"/>
    <text x="50" y="${50 + tam * 0.36}" text-anchor="middle" class="t-moneda" font-size="${tam}" fill="${tinta}">${texto}</text>
    <g clip-path="url(#${id}c)"><rect class="brillo" x="-50" y="-10" width="30" height="120" fill="url(#${id}b)" transform="skewX(-18)"/></g>
  </svg>`;
}

export const esBilleteArte = (v) => Number(v) >= 20;
export const svgDinero = (v, o) => (esBilleteArte(v) ? svgBillete(v, o) : svgMoneda(v, o));
