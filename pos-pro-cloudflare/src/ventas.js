// Motor de precios, ventas, cancelaciones, devoluciones y turnos de caja.
import {
  HttpError, r2, r3, esGranel, numero, texto, exigir, puede, verificarSecreto, leerConfig, sqlAuditar, offsetHoras,
  LOGIN_MAX, verificarBloqueo, registrarFallo, limpiarFallos,
} from './lib.js';
import { cajonTurno, sumaPiezas } from './cajon.js';

export const METODOS = ['efectivo', 'tarjeta', 'transferencia', 'vales', 'credito', 'puntos'];
const MAX_LINEAS = 300;

// Valida la autorización de un supervisor (usuario + PIN o contraseña).
// Lleva límite de intentos: por supervisor y por quien pide la autorización,
// para que nadie pueda adivinar un PIN probando combinaciones.
export async function supervisor(env, auth, permiso, quien = null) {
  if (!auth || !auth.usuario || !(auth.pin || auth.password)) return null;
  const nombre = String(auth.usuario).trim().toLowerCase().slice(0, 60);
  const claveSup = `sup:${nombre}`;
  const claves = [[claveSup, LOGIN_MAX]];
  if (quien && quien.id) claves.push([`supde:${quien.id}`, LOGIN_MAX * 2]);
  await verificarBloqueo(env, claves.map(([c]) => c));
  const u = await env.DB.prepare('SELECT * FROM usuarios WHERE usuario = ? AND activo = 1').bind(nombre).first();
  let ok = false;
  if (u && u.rol !== 'cajero') {
    ok = auth.pin ? await verificarSecreto(String(auth.pin), u.pin_hash) : await verificarSecreto(String(auth.password), u.pass_hash);
    if (ok && permiso && !puede(u, permiso)) ok = false;
  }
  if (!ok) {
    await registrarFallo(env, claves);
    await env.DB.batch([sqlAuditar(env, quien, 'autorizacion_fallida', `Intento de autorización como ${nombre}`, null)]);
    return null;
  }
  await limpiarFallos(env, claveSup);
  return u;
}

async function exigirOAutorizar(env, usuario, permiso, auth, accion) {
  if (puede(usuario, permiso)) return usuario;
  const sup = await supervisor(env, auth, permiso, usuario);
  if (!sup) throw new HttpError(403, `${accion} requiere autorización de un gerente`, { requiere_autorizacion: true });
  return sup;
}

async function promocionesActivas(env, cfg) {
  const off = `${offsetHoras(cfg)} hours`;
  const { results } = await env.DB.prepare(
    `SELECT * FROM promociones WHERE activa = 1
       AND (inicio IS NULL OR inicio = '' OR inicio <= date('now', ?))
       AND (fin IS NULL OR fin = '' OR fin >= date('now', ?))`,
  ).bind(off, off).all();
  return results;
}

function mejorPromo(promos, prod, cantidad, precio) {
  let mejor = null;
  const bruto = precio * cantidad;
  for (const p of promos) {
    const aplica = p.alcance === 'todo'
      || (p.alcance === 'producto' && p.producto_id === prod.id)
      || (p.alcance === 'categoria' && prod.categoria_id && p.categoria_id === prod.categoria_id);
    if (!aplica) continue;
    let desc = 0;
    if (p.tipo === 'porcentaje') desc = bruto * Math.min(Math.max(p.valor, 0), 100) / 100;
    else if (p.tipo === 'nxm' && !esGranel(prod.unidad) && p.lleva > p.paga && p.paga > 0) {
      desc = Math.floor(cantidad / p.lleva) * (p.lleva - p.paga) * precio;
    }
    desc = r2(desc);
    if (desc > 0 && (!mejor || desc > mejor.descuento)) mejor = { nombre: p.nombre, descuento: desc };
  }
  return mejor;
}

/**
 * Calcula precios en el servidor. El navegador nunca decide el total.
 * items: [{producto_id, cantidad, descuento_pct?, precio_manual?}]
 */
export async function cotizar(env, usuario, body, cfg) {
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) throw new HttpError(400, 'La venta no tiene productos');
  if (items.length > MAX_LINEAS) throw new HttpError(400, 'Demasiadas líneas en una venta');

  const ids = [...new Set(items.map((i) => Number(i.producto_id)).filter(Number.isInteger))];
  if (!ids.length) throw new HttpError(400, 'Productos inválidos');
  const { results: prods } = await env.DB.prepare(
    `SELECT * FROM productos WHERE id IN (${ids.map(() => '?').join(',')})`,
  ).bind(...ids).all();
  const porId = new Map(prods.map((p) => [p.id, p]));
  const promos = await promocionesActivas(env, cfg);

  const descGlobalPct = numero(body.descuento_pct, 'Descuento general', { min: 0, max: 100 }) || 0;
  let requiereAutorizacion = null;
  let maxPctManual = descGlobalPct;
  let precioManual = false;

  const lineas = items.map((it) => {
    const prod = porId.get(Number(it.producto_id));
    if (!prod || !prod.activo) throw new HttpError(400, 'Un producto ya no está disponible; recarga el catálogo');
    const cantidad = r3(numero(it.cantidad, `Cantidad de ${prod.nombre}`, { min: 0.001, max: 100000, requerido: true }));
    if (!esGranel(prod.unidad) && !Number.isInteger(cantidad)) {
      throw new HttpError(400, `${prod.nombre} se vende por ${prod.unidad}: la cantidad debe ser entera`);
    }
    let precio = prod.precio;
    let etiqueta = null;
    if (it.precio_manual !== undefined && it.precio_manual !== null && it.precio_manual !== '') {
      precio = r2(numero(it.precio_manual, `Precio de ${prod.nombre}`, { min: 0, max: 10_000_000 }));
      if (precio !== prod.precio) { precioManual = true; etiqueta = 'Precio especial'; }
    } else if (prod.precio_mayoreo && prod.cantidad_mayoreo && cantidad >= prod.cantidad_mayoreo) {
      precio = prod.precio_mayoreo;
      etiqueta = 'Mayoreo';
    }
    const bruto = r2(precio * cantidad);
    const promo = etiqueta ? null : mejorPromo(promos, prod, cantidad, precio);
    const descPromo = promo ? promo.descuento : 0;
    const pct = numero(it.descuento_pct, `Descuento de ${prod.nombre}`, { min: 0, max: 100 }) || 0;
    maxPctManual = Math.max(maxPctManual, pct);
    const descManual = r2((bruto - descPromo) * pct / 100);
    return {
      prod, cantidad, precio, precio_lista: prod.precio, bruto,
      descuento: r2(descPromo + descManual), promocion: promo?.nombre || etiqueta,
    };
  });

  // Descuento general prorrateado entre las líneas.
  if (descGlobalPct > 0) {
    for (const l of lineas) l.descuento = r2(l.descuento + (l.bruto - l.descuento) * descGlobalPct / 100);
  }

  const limite = usuario.rol === 'admin' ? 100 : Number(usuario.rol === 'gerente' ? cfg.desc_max_gerente : cfg.desc_max_cajero) || 0;
  if (maxPctManual > limite) requiereAutorizacion = `Descuento mayor a ${limite}%`;
  if (precioManual && !puede(usuario, 'cambiar_precio')) requiereAutorizacion = 'Cambio de precio';

  let subtotal = 0; let descuento = 0; let impuestos = 0; let total = 0; let costo = 0; let articulos = 0;
  for (const l of lineas) {
    l.total = r2(l.bruto - l.descuento);
    l.iva_monto = l.prod.iva > 0 ? r2(l.total - l.total / (1 + l.prod.iva)) : 0;
    subtotal += l.bruto; descuento += l.descuento; impuestos += l.iva_monto; total += l.total;
    costo += l.prod.costo * l.cantidad;
    articulos += esGranel(l.prod.unidad) ? 1 : l.cantidad;
  }
  return {
    lineas,
    subtotal: r2(subtotal), descuento: r2(descuento), impuestos: r2(impuestos), total: r2(total),
    costo: r2(costo), articulos: r3(articulos), requiereAutorizacion,
  };
}

export function resumenCotizacion(c) {
  return {
    subtotal: c.subtotal, descuento: c.descuento, impuestos: c.impuestos, total: c.total, articulos: c.articulos,
    requiere_autorizacion: c.requiereAutorizacion,
    lineas: c.lineas.map((l) => ({
      producto_id: l.prod.id, nombre: l.prod.nombre, cantidad: l.cantidad, unidad: l.prod.unidad,
      precio: l.precio, precio_lista: l.precio_lista, bruto: l.bruto, descuento: l.descuento,
      promocion: l.promocion, total: l.total,
    })),
  };
}

export async function turnoAbierto(env, caja) {
  return env.DB.prepare('SELECT * FROM turnos WHERE caja = ? AND cerrado IS NULL').bind(caja).first();
}

function nombreCaja(v, cfg) {
  const cajas = String(cfg.cajas || 'Caja 1').split(',').map((s) => s.trim()).filter(Boolean);
  const c = texto(v, 'Caja', { max: 40 }) || cajas[0] || 'Caja 1';
  if (!cajas.includes(c)) throw new HttpError(400, `La caja "${c}" no existe en la configuración`);
  return c;
}

export async function crearVenta(env, usuario, body, request, { simulada = false } = {}) {
  exigir(usuario, 'vender');
  const cfg = await leerConfig(env);
  const uid = texto(body.uid, 'uid', { max: 64 }) || crypto.randomUUID();
  if (!/^[\w-]{8,64}$/u.test(uid)) throw new HttpError(400, 'uid inválido');

  const existente = await env.DB.prepare('SELECT id FROM ventas WHERE uid = ?').bind(uid).first();
  if (existente) return { venta: await detalleVenta(env, existente.id), duplicada: true };

  const caja = nombreCaja(body.caja, cfg);
  // Las ventas simuladas no entran a ninguna caja real, para no descuadrar el efectivo ni los cortes.
  const turno = simulada ? null : await turnoAbierto(env, caja);
  const offline = body.offline ? 1 : 0;
  if (!turno && cfg.requerir_turno === '1' && !offline && !simulada) {
    throw new HttpError(409, `Abre la ${caja} (fondo inicial) antes de vender`, { requiere_turno: true });
  }

  const cot = await cotizar(env, usuario, body, cfg);
  let autorizo = null;
  if (cot.requiereAutorizacion) {
    autorizo = await supervisor(env, body.autorizacion, 'cambiar_precio', usuario);
    if (!autorizo) throw new HttpError(403, `${cot.requiereAutorizacion}: requiere autorización de un gerente`, { requiere_autorizacion: true });
  }

  // Cliente
  let cliente = null;
  if (body.cliente_id) {
    cliente = await env.DB.prepare('SELECT * FROM clientes WHERE id = ? AND activo = 1').bind(Number(body.cliente_id)).first();
    if (!cliente) throw new HttpError(400, 'El cliente no existe');
  }

  // Pagos
  const pagosIn = Array.isArray(body.pagos) ? body.pagos : [];
  if (!pagosIn.length) throw new HttpError(400, 'Falta la forma de pago');
  let restante = cot.total;
  let recibido = 0;
  let efectivoIn = 0;
  let cambio = 0;
  const pagos = [];
  const ordenados = [...pagosIn].sort((a, b) => (a.metodo === 'efectivo') - (b.metodo === 'efectivo'));
  for (const p of ordenados) {
    const metodo = String(p.metodo || '');
    if (!METODOS.includes(metodo)) throw new HttpError(400, `Forma de pago inválida: ${metodo}`);
    const monto = r2(numero(p.monto, 'Monto del pago', { min: 0.01, max: 100_000_000, requerido: true }));
    recibido = r2(recibido + monto);
    if (metodo === 'efectivo') {
      efectivoIn = r2(efectivoIn + monto);
      const aplicado = Math.min(monto, Math.max(restante, 0));
      cambio = r2(cambio + monto - aplicado);
      if (aplicado > 0) pagos.push({ metodo, monto: r2(aplicado), referencia: null });
      restante = r2(restante - aplicado);
      continue;
    }
    if (monto > restante + 0.009) throw new HttpError(400, `El pago con ${metodo} es mayor a lo que falta por pagar`);
    if (metodo === 'credito') {
      if (!cliente) throw new HttpError(400, 'Para vender a crédito selecciona un cliente');
      if (r2(cliente.saldo + monto) > cliente.limite_credito + 0.009) {
        throw new HttpError(400, `Crédito insuficiente: disponible $${r2(cliente.limite_credito - cliente.saldo).toFixed(2)}`);
      }
    }
    if (metodo === 'puntos') {
      if (!cliente) throw new HttpError(400, 'Para pagar con puntos selecciona un cliente');
      const valor = Number(cfg.puntos_valor) || 1;
      if (monto > r2(cliente.puntos * valor) + 0.009) throw new HttpError(400, 'El cliente no tiene puntos suficientes');
    }
    pagos.push({ metodo, monto, referencia: texto(p.referencia, 'Referencia', { max: 80 }) });
    restante = r2(restante - monto);
  }
  if (restante > 0.009) throw new HttpError(400, `Falta por pagar $${restante.toFixed(2)}`);

  // Existencias
  if (cfg.permitir_sin_stock !== '1') {
    const req = new Map();
    for (const l of cot.lineas) if (l.prod.inventariable) req.set(l.prod.id, (req.get(l.prod.id) || 0) + l.cantidad);
    for (const [id, cant] of req) {
      const p = cot.lineas.find((l) => l.prod.id === id).prod;
      if (p.stock < cant - 0.0005) throw new HttpError(409, `No hay existencia suficiente de ${p.nombre} (quedan ${r3(p.stock)})`);
    }
  }

  const puntosUsados = r2(pagos.filter((p) => p.metodo === 'puntos').reduce((s, p) => s + p.monto, 0) / (Number(cfg.puntos_valor) || 1));
  const baseLealtad = cot.total - pagos.filter((p) => p.metodo === 'puntos').reduce((s, p) => s + p.monto, 0);
  const puntosGanados = cliente ? r2(Math.max(baseLealtad, 0) * (Number(cfg.puntos_pct) || 0) / 100) : 0;
  const credito = r2(pagos.filter((p) => p.metodo === 'credito').reduce((s, p) => s + p.monto, 0));

  let fecha = offline && typeof body.fecha === 'string' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/u.test(body.fecha)
    ? body.fecha.replace('T', ' ').slice(0, 19) : null;
  if (fecha) {
    // Una venta guardada sin conexión solo puede traer una fecha reciente: ni futura ni de hace más de 3 días.
    const ms = Date.parse(`${fecha.replace(' ', 'T')}Z`);
    if (!Number.isFinite(ms) || ms > Date.now() + 5 * 60_000 || ms < Date.now() - 3 * 86_400_000) fecha = null;
  }

  // Billetes y monedas: lo que dio el cliente y el cambio que se le entregó (solo si cuadran con los montos).
  const denRecibido = conteoDenominaciones(body.den_recibido);
  const denCambio = conteoDenominaciones(body.den_cambio);
  const cuadra = (j, monto) => j && Math.abs(sumaPiezas(JSON.parse(j)) - monto) < 0.01;

  const db = env.DB;
  const ventaSql = `(SELECT id FROM ventas WHERE uid = ?)`;
  const stmts = [
    db.prepare(`INSERT INTO ventas (uid, fecha, usuario_id, turno_id, cliente_id, articulos, subtotal, descuento, impuestos, total,
                costo_total, pagado, cambio, puntos_ganados, puntos_usados, notas, offline, den_recibido, den_cambio, simulada)
                VALUES (?, COALESCE(?, datetime('now')), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(uid, fecha, usuario.id, turno?.id ?? null, cliente?.id ?? null, cot.articulos, cot.subtotal, cot.descuento,
        cot.impuestos, cot.total, cot.costo, recibido, cambio, puntosGanados, puntosUsados,
        texto(body.notas, 'Notas', { max: 300 }), offline,
        efectivoIn > 0 && cuadra(denRecibido, efectivoIn) ? denRecibido : null, cambio > 0 && cuadra(denCambio, cambio) ? denCambio : null,
        simulada ? 1 : 0),
  ];
  for (const l of cot.lineas) {
    stmts.push(db.prepare(`INSERT INTO venta_items (venta_id, producto_id, nombre, codigo, unidad, cantidad, precio, precio_lista,
                 descuento, promocion, iva, total, costo) VALUES (${ventaSql}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(uid, l.prod.id, l.prod.nombre, l.prod.codigo || l.prod.sku, l.prod.unidad, l.cantidad, l.precio, l.precio_lista,
        l.descuento, l.promocion, l.prod.iva, l.total, l.prod.costo));
    if (l.prod.inventariable) {
      stmts.push(db.prepare("UPDATE productos SET stock = stock - ?, actualizado = datetime('now') WHERE id = ?").bind(l.cantidad, l.prod.id));
      stmts.push(db.prepare(`INSERT INTO kardex (producto_id, tipo, cantidad, stock_final, costo, referencia, usuario_id)
                 VALUES (?, 'venta', ?, (SELECT stock FROM productos WHERE id = ?), ?, 'Venta ' || ${ventaSql}, ?)`)
        .bind(l.prod.id, -l.cantidad, l.prod.id, l.prod.costo, uid, usuario.id));
    }
  }
  for (const p of pagos) {
    stmts.push(db.prepare(`INSERT INTO pagos (venta_id, metodo, monto, referencia) VALUES (${ventaSql}, ?, ?, ?)`)
      .bind(uid, p.metodo, p.monto, p.referencia));
  }
  if (cliente) {
    stmts.push(db.prepare('UPDATE clientes SET puntos = puntos - ? + ?, saldo = saldo + ? WHERE id = ?')
      .bind(puntosUsados, puntosGanados, credito, cliente.id));
  }
  if (autorizo) {
    stmts.push(sqlAuditar(env, autorizo, 'autorizacion', `Autorizó "${cot.requiereAutorizacion}" en venta ${uid} de ${usuario.usuario}`, request));
  }
  await db.batch(stmts);
  const v = await db.prepare('SELECT id FROM ventas WHERE uid = ?').bind(uid).first();
  return { venta: await detalleVenta(env, v.id) };
}

export async function detalleVenta(env, id) {
  const venta = await env.DB.prepare(
    `SELECT v.*, u.nombre AS cajero, t.caja, c.nombre AS cliente, c.telefono AS cliente_telefono,
            c.puntos AS cliente_puntos, c.saldo AS cliente_saldo
       FROM ventas v JOIN usuarios u ON u.id = v.usuario_id
       LEFT JOIN turnos t ON t.id = v.turno_id LEFT JOIN clientes c ON c.id = v.cliente_id WHERE v.id = ?`,
  ).bind(id).first();
  if (!venta) throw new HttpError(404, 'Venta no encontrada');
  const [items, pagos, devs] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM venta_items WHERE venta_id = ? ORDER BY id').bind(id),
    env.DB.prepare('SELECT metodo, monto, referencia FROM pagos WHERE venta_id = ? ORDER BY id').bind(id),
    env.DB.prepare(`SELECT d.*, u.nombre AS usuario FROM devoluciones d JOIN usuarios u ON u.id = d.usuario_id
                    WHERE venta_id = ? ORDER BY d.id`).bind(id),
  ]);
  venta.folio = String(venta.id).padStart(6, '0');
  venta.items = items.results;
  venta.pagos = pagos.results;
  venta.devoluciones = devs.results.map((d) => ({ ...d, detalle: JSON.parse(d.detalle || '[]') }));
  return venta;
}

export async function cancelarVenta(env, usuario, id, body, request) {
  const autorizo = await exigirOAutorizar(env, usuario, 'cancelar', body.autorizacion, 'Cancelar una venta');
  const motivo = texto(body.motivo, 'Motivo', { max: 200, requerido: true });
  const venta = await detalleVenta(env, id);
  if (venta.estado !== 'pagada') throw new HttpError(409, 'Solo se pueden cancelar ventas pagadas sin devoluciones');
  if (venta.turno_id) {
    const t = await env.DB.prepare('SELECT cerrado FROM turnos WHERE id = ?').bind(venta.turno_id).first();
    if (t?.cerrado) throw new HttpError(409, 'El turno de esta venta ya se cerró: haz una devolución en lugar de cancelar');
  }
  const db = env.DB;
  const stmts = [
    db.prepare("UPDATE ventas SET estado = 'cancelada', cancelada_por = ?, motivo_cancelacion = ? WHERE id = ? AND estado = 'pagada'")
      .bind(autorizo.id, motivo, id),
  ];
  for (const it of venta.items) {
    if (!it.producto_id) continue;
    stmts.push(db.prepare("UPDATE productos SET stock = stock + ? WHERE id = ? AND inventariable = 1").bind(it.cantidad, it.producto_id));
    stmts.push(db.prepare(`INSERT INTO kardex (producto_id, tipo, cantidad, stock_final, referencia, usuario_id)
               SELECT id, 'cancelacion', ?, stock, ?, ? FROM productos WHERE id = ? AND inventariable = 1`)
      .bind(it.cantidad, `Cancelación venta ${venta.folio}`, autorizo.id, it.producto_id));
  }
  if (venta.cliente_id) {
    const credito = venta.pagos.filter((p) => p.metodo === 'credito').reduce((s, p) => s + p.monto, 0);
    stmts.push(db.prepare('UPDATE clientes SET puntos = puntos + ? - ?, saldo = saldo - ? WHERE id = ?')
      .bind(venta.puntos_usados, venta.puntos_ganados, r2(credito), venta.cliente_id));
  }
  stmts.push(sqlAuditar(env, usuario, 'venta_cancelada', `Venta ${venta.folio} $${venta.total} — ${motivo}` +
    (autorizo.id !== usuario.id ? ` (autorizó ${autorizo.usuario})` : ''), request));
  await db.batch(stmts);
  return detalleVenta(env, id);
}

export async function devolucion(env, usuario, id, body, request) {
  const autorizo = await exigirOAutorizar(env, usuario, 'devoluciones', body.autorizacion, 'Una devolución');
  const cfg = await leerConfig(env);
  const motivo = texto(body.motivo, 'Motivo', { max: 200, requerido: true });
  const metodo = String(body.metodo || 'efectivo');
  if (!['efectivo', 'tarjeta', 'transferencia', 'credito', 'vales'].includes(metodo)) throw new HttpError(400, 'Método de reembolso inválido');
  const regresar = body.regresar_inventario !== false;
  const venta = await detalleVenta(env, id);
  if (venta.estado === 'cancelada' || venta.estado === 'devuelta') throw new HttpError(409, 'Esta venta ya no admite devoluciones');
  if (metodo === 'credito' && !venta.cliente_id) throw new HttpError(400, 'La venta no tiene cliente para abonar a su crédito');

  const pedidos = Array.isArray(body.items) ? body.items : [];
  const detalle = [];
  let total = 0;
  for (const p of pedidos) {
    const it = venta.items.find((i) => i.id === Number(p.item_id));
    if (!it) throw new HttpError(400, 'Artículo no pertenece a la venta');
    const cant = r3(numero(p.cantidad, 'Cantidad a devolver', { min: 0.001, requerido: true }));
    if (cant > r3(it.cantidad - it.devuelto) + 0.0005) throw new HttpError(400, `Solo quedan ${r3(it.cantidad - it.devuelto)} de ${it.nombre} por devolver`);
    if (!esGranel(it.unidad) && !Number.isInteger(cant)) throw new HttpError(400, `${it.nombre}: cantidad entera`);
    const monto = r2(it.total / it.cantidad * cant);
    total += monto;
    detalle.push({ item_id: it.id, producto_id: it.producto_id, nombre: it.nombre, cantidad: cant, monto });
  }
  if (!detalle.length) throw new HttpError(400, 'Selecciona qué artículos se devuelven');
  total = r2(total);

  let turnoId = null;
  if (metodo === 'efectivo') {
    const caja = nombreCaja(body.caja, cfg);
    const turno = await turnoAbierto(env, caja);
    if (!turno) throw new HttpError(409, `Abre la ${caja} para devolver efectivo`, { requiere_turno: true });
    turnoId = turno.id;
  }

  const db = env.DB;
  const stmts = [];
  let restanteTotal = 0;
  for (const d of detalle) {
    stmts.push(db.prepare('UPDATE venta_items SET devuelto = devuelto + ? WHERE id = ?').bind(d.cantidad, d.item_id));
    if (regresar && d.producto_id) {
      stmts.push(db.prepare('UPDATE productos SET stock = stock + ? WHERE id = ? AND inventariable = 1').bind(d.cantidad, d.producto_id));
      stmts.push(db.prepare(`INSERT INTO kardex (producto_id, tipo, cantidad, stock_final, referencia, usuario_id)
                 SELECT id, 'devolucion', ?, stock, ?, ? FROM productos WHERE id = ? AND inventariable = 1`)
        .bind(d.cantidad, `Devolución venta ${venta.folio}`, usuario.id, d.producto_id));
    }
  }
  for (const it of venta.items) {
    const dev = detalle.filter((d) => d.item_id === it.id).reduce((s, d) => s + d.cantidad, 0);
    restanteTotal += it.cantidad - it.devuelto - dev;
  }
  const estado = restanteTotal <= 0.0005 ? 'devuelta' : 'devolucion_parcial';
  stmts.push(db.prepare('UPDATE ventas SET estado = ? WHERE id = ?').bind(estado, id));
  stmts.push(db.prepare(`INSERT INTO devoluciones (venta_id, usuario_id, turno_id, motivo, metodo, total, detalle)
             VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(id, usuario.id, turnoId, motivo, metodo, total, JSON.stringify(detalle)));
  if (venta.cliente_id) {
    const proporcion = venta.total > 0 ? total / venta.total : 0;
    const puntos = r2(venta.puntos_ganados * proporcion);
    stmts.push(db.prepare('UPDATE clientes SET puntos = MAX(puntos - ?, 0), saldo = MAX(saldo - ?, 0) WHERE id = ?')
      .bind(puntos, metodo === 'credito' ? total : 0, venta.cliente_id));
  }
  stmts.push(sqlAuditar(env, usuario, 'devolucion', `Venta ${venta.folio}: $${total} (${metodo}) — ${motivo}` +
    (autorizo.id !== usuario.id ? ` (autorizó ${autorizo.usuario})` : ''), request));
  await db.batch(stmts);
  return { total, venta: await detalleVenta(env, id) };
}

// ---------------- Turnos / cortes de caja ----------------
export async function resumenTurno(env, turno) {
  const id = turno.id;
  const [porMetodo, ventas, movs, devs, abonos, cancel] = await env.DB.batch([
    env.DB.prepare(`SELECT p.metodo, SUM(p.monto) AS total, COUNT(DISTINCT p.venta_id) AS ventas FROM pagos p
                    JOIN ventas v ON v.id = p.venta_id WHERE v.turno_id = ? AND v.estado != 'cancelada' GROUP BY p.metodo`).bind(id),
    env.DB.prepare(`SELECT COUNT(*) AS tickets, COALESCE(SUM(total),0) AS total, COALESCE(SUM(descuento),0) AS descuentos,
                    COALESCE(SUM(impuestos),0) AS impuestos, COALESCE(SUM(articulos),0) AS articulos
                    FROM ventas WHERE turno_id = ? AND estado != 'cancelada'`).bind(id),
    env.DB.prepare(`SELECT m.*, u.nombre AS usuario FROM movimientos_caja m JOIN usuarios u ON u.id = m.usuario_id
                    WHERE turno_id = ? ORDER BY m.id`).bind(id),
    env.DB.prepare(`SELECT metodo, SUM(total) AS total, COUNT(*) AS n FROM devoluciones WHERE turno_id = ? GROUP BY metodo`).bind(id),
    env.DB.prepare(`SELECT metodo, SUM(monto) AS total, COUNT(*) AS n FROM abonos WHERE turno_id = ? GROUP BY metodo`).bind(id),
    env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total FROM ventas WHERE turno_id = ? AND estado = 'cancelada'`).bind(id),
  ]);
  const m = Object.fromEntries(porMetodo.results.map((r) => [r.metodo, r2(r.total)]));
  const entradas = r2(movs.results.filter((x) => x.tipo === 'entrada').reduce((s, x) => s + x.monto, 0));
  const salidas = r2(movs.results.filter((x) => x.tipo === 'salida').reduce((s, x) => s + x.monto, 0));
  const devEfectivo = r2(devs.results.filter((x) => x.metodo === 'efectivo').reduce((s, x) => s + x.total, 0));
  const abonosEfectivo = r2(abonos.results.filter((x) => x.metodo === 'efectivo').reduce((s, x) => s + x.total, 0));
  const esperado = r2(turno.fondo + (m.efectivo || 0) + entradas - salidas - devEfectivo + abonosEfectivo);
  const v = ventas.results[0];
  const cajon = await cajonTurno(env, turno, await leerConfig(env), { esperado, movimientos: movs.results });
  return {
    turno,
    ventas: { tickets: v.tickets, total: r2(v.total), descuentos: r2(v.descuentos), impuestos: r2(v.impuestos), articulos: r3(v.articulos),
      promedio: v.tickets ? r2(v.total / v.tickets) : 0 },
    por_metodo: m,
    movimientos: movs.results,
    entradas, salidas,
    devoluciones: devs.results,
    abonos: abonos.results,
    canceladas: cancel.results[0],
    efectivo_esperado: esperado,
    cajon,
  };
}

/** Conteo de billetes/monedas { "500": 2, "0.5": 4 } validado y serializado (o null). */
export function conteoDenominaciones(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const limpio = {};
  for (const [d, n] of Object.entries(v).slice(0, 30)) {
    const den = Number(d);
    const cant = Math.floor(Number(n));
    if (Number.isFinite(den) && den > 0 && den <= 100000 && Number.isFinite(cant) && cant > 0 && cant <= 100000) limpio[String(den)] = cant;
  }
  return Object.keys(limpio).length ? JSON.stringify(limpio) : null;
}

export async function abrirTurno(env, usuario, body, request) {
  exigir(usuario, 'turno');
  const cfg = await leerConfig(env);
  const caja = nombreCaja(body.caja, cfg);
  const fondo = r2(numero(body.fondo, 'Fondo inicial', { min: 0, max: 1_000_000 }) || 0);
  if (await turnoAbierto(env, caja)) throw new HttpError(409, `La ${caja} ya está abierta`);
  const den = conteoDenominaciones(body.denominaciones);
  try {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO turnos (usuario_id, caja, fondo, denominaciones_apertura) VALUES (?, ?, ?, ?)').bind(usuario.id, caja, fondo, den),
      sqlAuditar(env, usuario, 'turno_abierto', `${caja} con fondo $${fondo}`, request),
    ]);
  } catch (e) {
    if (String(e).includes('UNIQUE')) throw new HttpError(409, `La ${caja} ya está abierta`);
    throw e;
  }
  return resumenTurno(env, await turnoAbierto(env, caja));
}

export async function movimientoCaja(env, usuario, body, request) {
  exigir(usuario, 'turno');
  const cfg = await leerConfig(env);
  const caja = nombreCaja(body.caja, cfg);
  const turno = await turnoAbierto(env, caja);
  if (!turno) throw new HttpError(409, `La ${caja} no está abierta`);
  if (turno.usuario_id !== usuario.id && !puede(usuario, 'turnos_todos')) {
    throw new HttpError(403, 'Solo quien abrió la caja o un gerente puede registrar movimientos en ella');
  }
  const tipo = body.tipo === 'entrada' ? 'entrada' : body.tipo === 'salida' ? 'salida' : null;
  if (!tipo) throw new HttpError(400, 'Tipo de movimiento inválido');
  const monto = r2(numero(body.monto, 'Monto', { min: 0.01, max: 1_000_000, requerido: true }));
  const motivo = texto(body.motivo, 'Motivo', { max: 160, requerido: true });
  if (tipo === 'salida') {
    const res = await resumenTurno(env, turno);
    if (monto > res.efectivo_esperado + 0.009) throw new HttpError(400, `En caja solo debería haber $${res.efectivo_esperado.toFixed(2)}`);
  }
  await env.DB.batch([
    env.DB.prepare('INSERT INTO movimientos_caja (turno_id, tipo, monto, motivo, usuario_id, denominaciones) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(turno.id, tipo, monto, motivo, usuario.id, conteoDenominaciones(body.denominaciones)),
    sqlAuditar(env, usuario, `caja_${tipo}`, `${caja}: $${monto} — ${motivo}`, request),
  ]);
  return resumenTurno(env, turno);
}

export async function cerrarTurno(env, usuario, body, request) {
  exigir(usuario, 'turno');
  const cfg = await leerConfig(env);
  const caja = nombreCaja(body.caja, cfg);
  const turno = await turnoAbierto(env, caja);
  if (!turno) throw new HttpError(409, `La ${caja} no está abierta`);
  if (turno.usuario_id !== usuario.id && !puede(usuario, 'turnos_todos')) {
    throw new HttpError(403, 'Solo quien abrió la caja o un gerente puede cerrarla');
  }
  const contado = r2(numero(body.contado, 'Efectivo contado', { min: 0, max: 100_000_000, requerido: true }));
  const res = await resumenTurno(env, turno);
  const diferencia = r2(contado - res.efectivo_esperado);
  const denom = conteoDenominaciones(body.denominaciones);
  await env.DB.batch([
    env.DB.prepare(`UPDATE turnos SET cerrado = datetime('now'), cerrado_por = ?, esperado = ?, contado = ?, diferencia = ?,
                    denominaciones = ?, notas = ? WHERE id = ? AND cerrado IS NULL`)
      .bind(usuario.id, res.efectivo_esperado, contado, diferencia, denom, texto(body.notas, 'Notas', { max: 300 }), turno.id),
    sqlAuditar(env, usuario, 'turno_cerrado', `${caja}: esperado $${res.efectivo_esperado}, contado $${contado}, diferencia $${diferencia}`, request),
  ]);
  return corteTurno(env, turno.id);
}

export async function corteTurno(env, id) {
  const turno = await env.DB.prepare(
    `SELECT t.*, u.nombre AS usuario, c.nombre AS cerro FROM turnos t JOIN usuarios u ON u.id = t.usuario_id
       LEFT JOIN usuarios c ON c.id = t.cerrado_por WHERE t.id = ?`,
  ).bind(id).first();
  if (!turno) throw new HttpError(404, 'Turno no encontrado');
  turno.denominaciones = turno.denominaciones ? JSON.parse(turno.denominaciones) : null;
  turno.denominaciones_apertura = turno.denominaciones_apertura ? JSON.parse(turno.denominaciones_apertura) : null;
  return resumenTurno(env, turno);
}
