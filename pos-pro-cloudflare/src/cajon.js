// Cajón en vivo: cuántos billetes y monedas de cada denominación debería haber en la caja,
// reconstruido con el fondo contado, lo que dio cada cliente, el cambio entregado, entradas, salidas,
// abonos y devoluciones. Lo que no se registró por pieza se estima con el desglose más común.
import { r2 } from './lib.js';

const cent = (v) => Math.round(Number(v) * 100);
const clave = (d) => String(Number(d));

export function listaDen(cfg) {
  return String(cfg?.denominaciones || '1000,500,200,100,50,20,10,5,2,1,0.5')
    .split(',').map(Number).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => b - a);
}

export const esBillete = (d) => Number(d) >= 20;

export function sumaPiezas(p) {
  return r2(Object.entries(p || {}).reduce((s, [d, n]) => s + Number(d) * Number(n), 0));
}

function leerJson(t) {
  if (!t) return null;
  if (typeof t === 'object') return t;
  try { const o = JSON.parse(t); return o && typeof o === 'object' ? o : null; } catch { return null; }
}

/** Desglose voraz sin límite (lo que normalmente entrega un cajero). */
export function desgloseLibre(monto, denoms) {
  let resta = cent(monto);
  const piezas = {};
  for (const d of denoms) {
    const c = cent(d);
    const n = Math.floor(resta / c);
    if (n > 0) { piezas[clave(d)] = n; resta -= n * c; }
  }
  return { piezas, sobra: resta / 100 };
}

/**
 * Arma un monto usando solo las piezas disponibles (búsqueda acotada: prueba primero lo más grande,
 * y si no cuadra se regresa a probar con menos piezas grandes). Si no hay forma exacta, completa con
 * el desglose libre y marca exacto = false.
 */
export function desgloseConLimite(monto, denoms, disponible) {
  const objetivo = cent(monto);
  if (objetivo <= 0) return { piezas: {}, exacto: true, sobra: 0 };
  const ds = denoms.map((d) => ({ d, c: cent(d), max: Math.max(Math.floor(Number(disponible?.[clave(d)]) || 0), 0) }));
  // Suma de lo que queda de i en adelante (para podar ramas imposibles).
  const resto = ds.map((_, i) => ds.slice(i).reduce((s, x) => s + x.c * x.max, 0));
  const usado = new Array(ds.length).fill(0);
  let pasos = 0;
  let hallado = null;
  const buscar = (i, falta) => {
    if (falta === 0) { hallado = [...usado]; return true; }
    if (i >= ds.length || falta > resto[i] || ++pasos > 4000) return false;
    const { c, max } = ds[i];
    for (let n = Math.min(Math.floor(falta / c), max); n >= 0; n -= 1) {
      usado[i] = n;
      if (buscar(i + 1, falta - n * c)) return true;
    }
    usado[i] = 0;
    return false;
  };
  buscar(0, objetivo);
  if (hallado) {
    const piezas = {};
    hallado.forEach((n, i) => { if (n > 0) piezas[clave(ds[i].d)] = n; });
    return { piezas, exacto: true, sobra: 0 };
  }
  // Sin forma exacta: toma lo que se pueda de lo disponible y completa con desglose libre.
  let falta = objetivo;
  const piezas = {};
  for (const { d, c, max } of ds) {
    const n = Math.min(Math.floor(falta / c), max);
    if (n > 0) { piezas[clave(d)] = n; falta -= n * c; }
  }
  const extra = desgloseLibre(falta / 100, denoms);
  for (const [d, n] of Object.entries(extra.piezas)) piezas[d] = (piezas[d] || 0) + n;
  return { piezas, exacto: false, sobra: extra.sobra };
}

const sumar = (cajon, piezas, signo = 1) => {
  for (const [d, n] of Object.entries(piezas || {})) {
    const k = clave(d);
    cajon[k] = (cajon[k] || 0) + signo * Math.floor(Number(n) || 0);
  }
};

/**
 * Reconstruye el cajón de un turno.
 * eventos: [{ fecha, tipo: 'entra'|'sale'|'venta', monto, piezas?, cambio?, piezasCambio? }]
 */
export function reconstruirCajon(turno, eventos, denoms) {
  const cajon = {};
  let conocido = 0; // pesos cuyo detalle se registró pieza por pieza
  let flujo = 0; // pesos que entraron o salieron en total
  const apertura = leerJson(turno.denominaciones_apertura);
  if (apertura && Math.abs(sumaPiezas(apertura) - Number(turno.fondo)) < 0.01) {
    sumar(cajon, apertura);
    conocido += Number(turno.fondo);
  } else if (Number(turno.fondo) > 0) {
    sumar(cajon, desgloseLibre(turno.fondo, denoms).piezas);
  }
  flujo += Number(turno.fondo) || 0;
  let faltoCambio = 0; // veces que el cambio no se pudo armar con lo que había
  // Saca un monto del cajón con lo que hay. Si no se puede exacto, "cambia" la pieza más chica que alcance
  // (como cuando el cajero pide cambio a otra caja): así el cajón siempre cuadra con el efectivo esperado.
  const retirar = (monto) => {
    const r = desgloseConLimite(monto, denoms, cajon);
    if (r.exacto) { sumar(cajon, r.piezas, -1); return; }
    faltoCambio += 1;
    let falta = cent(monto);
    for (const d of denoms) {
      const n = Math.min(Math.floor(falta / cent(d)), Math.max(cajon[clave(d)] || 0, 0));
      if (n > 0) { cajon[clave(d)] -= n; falta -= n * cent(d); }
    }
    if (falta <= 0) return;
    const pieza = [...denoms].reverse().find((d) => cent(d) >= falta && (cajon[clave(d)] || 0) > 0);
    if (pieza) {
      cajon[clave(pieza)] -= 1;
      sumar(cajon, desgloseLibre((cent(pieza) - falta) / 100, denoms).piezas);
    } else sumar(cajon, desgloseLibre(falta / 100, denoms).piezas, -1); // salió más de lo que había: queda como ajuste
  };
  for (const e of [...eventos].sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)))) {
    if (e.tipo === 'entra' || e.tipo === 'venta') {
      const p = leerJson(e.piezas);
      if (p && Math.abs(sumaPiezas(p) - e.monto) < 0.01) { sumar(cajon, p); conocido += e.monto; } else sumar(cajon, desgloseLibre(e.monto, denoms).piezas);
      flujo += e.monto;
    }
    const sale = e.tipo === 'sale' ? e.monto : e.tipo === 'venta' ? Number(e.cambio) || 0 : 0;
    if (sale > 0) {
      const pc = leerJson(e.tipo === 'sale' ? e.piezas : e.piezasCambio);
      // Se respeta lo registrado solo si esas piezas sí estaban en el cajón.
      const alcanza = pc && Object.entries(pc).every(([d, n]) => (cajon[clave(d)] || 0) >= Number(n));
      if (pc && alcanza && Math.abs(sumaPiezas(pc) - sale) < 0.01) { sumar(cajon, pc, -1); conocido += sale; } else {
        retirar(sale);
      }
      flujo += sale;
    }
  }
  // Nunca piezas negativas: si salió más de lo que había, el cajero dio algo distinto a lo registrado.
  const piezas = {};
  let ajuste = 0;
  for (const d of denoms) {
    const n = cajon[clave(d)] || 0;
    if (n > 0) piezas[clave(d)] = n;
    if (n < 0) ajuste += n * d;
  }
  // Denominaciones que ya no están en la configuración pero sí en el cajón.
  for (const [d, n] of Object.entries(cajon)) if (!(d in piezas) && n > 0 && !denoms.includes(Number(d))) piezas[d] = n;
  return { piezas, ajuste: r2(ajuste), precision: flujo > 0 ? Math.round((conocido / flujo) * 100) : 100, falto_cambio: faltoCambio };
}

/** Resumen listo para pantalla: totales de billetes/monedas, poco cambio y retiro sugerido. */
export function analizarCajon(base, denoms, { esperado, fondo, tope }) {
  const { piezas } = base;
  let billetes = 0; let monedas = 0; let nBilletes = 0; let nMonedas = 0;
  for (const [d, n] of Object.entries(piezas)) {
    if (esBillete(d)) { billetes += Number(d) * n; nBilletes += n; } else { monedas += Number(d) * n; nMonedas += n; }
  }
  // Poco cambio: denominaciones chicas (de $1 a $50) con menos de 3 piezas.
  const poco = denoms.filter((d) => d >= 1 && d <= 50 && (piezas[clave(d)] || 0) < 3).map((d) => ({ valor: d, n: piezas[clave(d)] || 0 }));
  // Retiro sugerido (sangría): si el efectivo pasa el tope, retira billetes grandes ($200+) dejando el cambio.
  let retiro = null;
  if (tope > 0 && esperado > tope) {
    const grandes = {};
    let monto = 0;
    const objetivo = esperado - Math.max(fondo, 0);
    for (const d of denoms.filter((x) => x >= 200)) {
      const disponibles = piezas[clave(d)] || 0;
      const n = Math.min(disponibles, Math.floor((objetivo - monto) / d));
      if (n > 0) { grandes[clave(d)] = n; monto += n * d; }
    }
    if (monto > 0) retiro = { monto: r2(monto), piezas: grandes };
  }
  return {
    piezas, total: r2(billetes + monedas), billetes: r2(billetes), monedas: r2(monedas), n_billetes: nBilletes, n_monedas: nMonedas,
    precision: base.precision, ajuste: base.ajuste, falto_cambio: base.falto_cambio, poco_cambio: poco, retiro, tope: tope || 0,
  };
}

/** Compara el conteo del corte contra el cajón estimado, denominación por denominación. */
export function compararArqueo(contado, estimado, denoms) {
  const c = leerJson(contado) || {};
  const e = estimado || {};
  const todas = [...new Set([...denoms.map(clave), ...Object.keys(c), ...Object.keys(e)])].sort((a, b) => Number(b) - Number(a));
  return todas.map((d) => ({ valor: Number(d), contado: Number(c[d]) || 0, estimado: Number(e[d]) || 0, diferencia: (Number(c[d]) || 0) - (Number(e[d]) || 0) }))
    .filter((f) => f.contado || f.estimado);
}

/** Cajón de un turno leyendo la base de datos. */
export async function cajonTurno(env, turno, cfg, { esperado, movimientos }) {
  const denoms = listaDen(cfg);
  const [ventas, devs, abonos] = await env.DB.batch([
    env.DB.prepare(`SELECT v.fecha, v.cambio, v.den_recibido, v.den_cambio,
                      COALESCE((SELECT SUM(p.monto) FROM pagos p WHERE p.venta_id = v.id AND p.metodo = 'efectivo'), 0) AS efectivo
                    FROM ventas v WHERE v.turno_id = ? AND v.estado != 'cancelada'`).bind(turno.id),
    env.DB.prepare("SELECT fecha, total FROM devoluciones WHERE turno_id = ? AND metodo = 'efectivo'").bind(turno.id),
    env.DB.prepare("SELECT fecha, monto FROM abonos WHERE turno_id = ? AND metodo = 'efectivo'").bind(turno.id),
  ]);
  const eventos = [];
  for (const v of ventas.results) {
    const recibido = r2(v.efectivo + v.cambio);
    if (recibido > 0) eventos.push({ fecha: v.fecha, tipo: 'venta', monto: recibido, piezas: v.den_recibido, cambio: v.cambio, piezasCambio: v.den_cambio });
  }
  for (const m of movimientos || []) eventos.push({ fecha: m.fecha, tipo: m.tipo === 'entrada' ? 'entra' : 'sale', monto: Number(m.monto), piezas: m.denominaciones });
  for (const d of devs.results) eventos.push({ fecha: d.fecha, tipo: 'sale', monto: Number(d.total) });
  for (const a of abonos.results) eventos.push({ fecha: a.fecha, tipo: 'entra', monto: Number(a.monto) });
  const base = reconstruirCajon(turno, eventos, denoms);
  const cajon = analizarCajon(base, denoms, { esperado, fondo: Number(turno.fondo) || 0, tope: Number(cfg.tope_efectivo) || 0 });
  if (turno.cerrado && turno.denominaciones) cajon.arqueo = compararArqueo(turno.denominaciones, cajon.piezas, denoms);
  return cajon;
}
