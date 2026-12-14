// Gastos del negocio, centro de avisos y panel de inicio en vivo.
import {
  HttpError, json, leerJson, texto, numero, r2, exigir, puede, leerConfig, offsetHoras, rangoUtc, sqlAuditar,
} from './lib.js';
import { movimientoCaja, resumenTurno } from './ventas.js';
import { datosDashboard } from './api.js';

export const METODOS_GASTO = ['efectivo', 'tarjeta', 'transferencia', 'otro'];
export const fechaLocal = (cfg, dias = 0) => new Date(Date.now() + offsetHoras(cfg) * 3600_000 + dias * 86400_000).toISOString().slice(0, 10);
export const categoriasGasto = (cfg) => String(cfg.categorias_gasto || 'Otros').split(',').map((x) => x.trim()).filter(Boolean);

/** Registra un gasto. Si se pagó con efectivo de la caja, también saca el dinero del turno abierto. */
export async function registrarGasto(env, yo, b, request, origen = 'pos') {
  exigir(yo, 'gastos');
  const cfg = await leerConfig(env);
  const concepto = texto(b.concepto, 'Concepto', { max: 160, requerido: true });
  const categoria = texto(b.categoria, 'Categoría', { max: 40 }) || 'Otros';
  const monto = r2(numero(b.monto, 'Monto', { min: 0.01, max: 10_000_000, requerido: true }));
  const metodo = METODOS_GASTO.includes(b.metodo) ? b.metodo : 'efectivo';
  const notas = texto(b.notas, 'Notas', { max: 500 }) || null;
  let turnoId = null;
  if (b.de_caja) {
    if (metodo !== 'efectivo') throw new HttpError(400, 'Solo un gasto en efectivo puede salir de la caja');
    const r = await movimientoCaja(env, yo, { caja: b.caja, tipo: 'salida', monto, motivo: `Gasto: ${concepto}`.slice(0, 160) }, request);
    turnoId = r.turno.id;
  }
  const g = await env.DB.prepare(`INSERT INTO gastos (categoria, concepto, monto, metodo, de_caja, turno_id, usuario_id, notas, origen)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`).bind(categoria, concepto, monto, metodo, turnoId ? 1 : 0, turnoId, yo.id, notas, origen).first();
  await sqlAuditar(env, yo, 'gasto', `${categoria}: ${concepto} $${monto}${turnoId ? ' (de caja)' : ''}`, request).run();
  return { gasto: g, categorias: categoriasGasto(cfg) };
}

export async function rutasGastos(env, yo, request, partes, metodo, url) {
  exigir(yo, 'gastos');
  const db = env.DB;
  if (!partes[1] && metodo === 'GET') {
    const cfg = await leerConfig(env);
    const r = rangoUtc(url.searchParams.get('desde'), url.searchParams.get('hasta'), cfg);
    const off = `${offsetHoras(cfg)} hours`;
    const [lista, cats] = await db.batch([
      db.prepare(`SELECT g.*, datetime(g.fecha, ?) AS fecha_local, u.nombre AS usuario, t.caja FROM gastos g
        LEFT JOIN usuarios u ON u.id = g.usuario_id LEFT JOIN turnos t ON t.id = g.turno_id
        WHERE g.fecha >= ? AND g.fecha < ? ORDER BY g.id DESC LIMIT 2000`).bind(off, r.ini, r.fin),
      db.prepare(`SELECT categoria, SUM(monto) AS total, COUNT(*) AS n FROM gastos WHERE cancelado = 0 AND fecha >= ? AND fecha < ?
        GROUP BY categoria ORDER BY total DESC`).bind(r.ini, r.fin),
    ]);
    const vigentes = lista.results.filter((g) => !g.cancelado);
    return json({
      desde: r.desde, hasta: r.hasta, gastos: lista.results, por_categoria: cats.results.map((c) => ({ ...c, total: r2(c.total) })),
      total: r2(vigentes.reduce((s, g) => s + g.monto, 0)), n: vigentes.length, categorias: categoriasGasto(cfg),
    });
  }
  if (!partes[1] && metodo === 'POST') {
    const r = await registrarGasto(env, yo, await leerJson(request), request);
    return json(r.gasto, 201);
  }
  const id = Number(partes[1]);
  if (Number.isInteger(id) && id > 0 && partes[2] === 'cancelar' && metodo === 'POST') {
    const g = await db.prepare('SELECT g.*, t.cerrado, t.caja FROM gastos g LEFT JOIN turnos t ON t.id = g.turno_id WHERE g.id = ?').bind(id).first();
    if (!g) throw new HttpError(404, 'Gasto no encontrado');
    if (g.cancelado) throw new HttpError(409, 'Ese gasto ya estaba cancelado');
    const stmts = [db.prepare('UPDATE gastos SET cancelado = 1 WHERE id = ?').bind(id)];
    // Si salió de una caja que sigue abierta, el dinero regresa al cajón.
    if (g.de_caja && g.turno_id && !g.cerrado) {
      stmts.push(db.prepare("INSERT INTO movimientos_caja (turno_id, tipo, monto, motivo, usuario_id) VALUES (?, 'entrada', ?, ?, ?)")
        .bind(g.turno_id, g.monto, `Gasto cancelado: ${g.concepto}`.slice(0, 160), yo.id));
    }
    stmts.push(sqlAuditar(env, yo, 'gasto_cancelado', `#${id} ${g.concepto} $${g.monto}`, request));
    await db.batch(stmts);
    return json({ ok: true, regreso_a_caja: !!(g.de_caja && g.turno_id && !g.cerrado) });
  }
  throw new HttpError(404, 'Ruta no encontrada');
}

/** Avisos para el usuario según su rol: stock, cajas olvidadas, cotizaciones por vencer, crédito, seguridad. */
export async function calcularAvisos(env, yo) {
  const db = env.DB;
  const avisos = [];
  const consultas = [
    db.prepare(`SELECT SUM(CASE WHEN stock <= 0 THEN 1 ELSE 0 END) AS agotados, SUM(CASE WHEN stock > 0 AND stock <= stock_min THEN 1 ELSE 0 END) AS bajo
      FROM productos WHERE activo = 1 AND inventariable = 1`),
    db.prepare("SELECT caja, abierto, (julianday('now') - julianday(abierto)) * 24 AS horas FROM turnos WHERE cerrado IS NULL"),
    db.prepare("SELECT COUNT(*) AS n, SUM(CASE WHEN vigencia < date('now') THEN 1 ELSE 0 END) AS vencidas FROM cotizaciones WHERE estado = 'abierta' AND vigencia <= date('now', '+2 days')"),
    db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(saldo - limite_credito),0) AS exceso FROM clientes WHERE activo = 1 AND limite_credito > 0 AND saldo > limite_credito'),
    db.prepare("SELECT COUNT(*) AS n FROM usuarios WHERE activo = 1 AND rol = 'admin' AND totp_secreto IS NULL"),
    db.prepare('SELECT (SELECT COUNT(*) FROM telegram_chats WHERE usuario_id = ?) AS mios, (SELECT valor FROM config WHERE clave = \'telegram_bot\') AS bot').bind(yo.id),
  ];
  const [st, tu, co, cl, dos, tg] = (await db.batch(consultas)).map((x) => x.results);
  const s = st[0] || {};
  if ((puede(yo, 'productos') || puede(yo, 'inventario')) && s.agotados > 0) {
    avisos.push({ id: 'agotados', nivel: 'alto', icono: '❌', titulo: `${s.agotados} producto${s.agotados === 1 ? '' : 's'} agotado${s.agotados === 1 ? '' : 's'}`, detalle: 'Ya no se pueden vender si no permites vender sin existencia.', ruta: 'inventario' });
  }
  if ((puede(yo, 'productos') || puede(yo, 'inventario')) && s.bajo > 0) {
    avisos.push({ id: 'bajo', nivel: 'medio', icono: '📦', titulo: `${s.bajo} con stock bajo`, detalle: 'Llegaron a su mínimo: revisa el pedido sugerido.', ruta: 'inventario' });
  }
  if (puede(yo, 'turnos_todos')) {
    for (const t of tu.filter((x) => x.horas >= 14)) {
      avisos.push({ id: `caja-${t.caja}`, nivel: 'alto', icono: '⏰', titulo: `${t.caja} lleva ${Math.floor(t.horas)} h abierta`, detalle: '¿Se les olvidó hacer el corte?', ruta: 'caja' });
    }
  }
  const c = co[0] || {};
  if (puede(yo, 'vender') && c.n > 0) {
    avisos.push({ id: 'cotizaciones', nivel: c.vencidas ? 'medio' : 'info', icono: '📝', titulo: `${c.n} cotización${c.n === 1 ? '' : 'es'} por vencer${c.vencidas ? ` (${c.vencidas} vencida${c.vencidas === 1 ? '' : 's'})` : ''}`, detalle: 'Llama al cliente para cerrar la venta.', ruta: 'venta' });
  }
  const k = cl[0] || {};
  if (puede(yo, 'clientes_editar') && k.n > 0) {
    avisos.push({ id: 'credito', nivel: 'medio', icono: '💳', titulo: `${k.n} cliente${k.n === 1 ? '' : 's'} pasado${k.n === 1 ? '' : 's'} de su crédito`, detalle: `Exceden su límite por $${r2(k.exceso).toFixed(2)} en total.`, ruta: 'clientes' });
  }
  if (puede(yo, 'usuarios') && dos[0]?.n > 0) {
    avisos.push({ id: '2fa', nivel: 'medio', icono: '🔐', titulo: `${dos[0].n} administrador${dos[0].n === 1 ? '' : 'es'} sin verificación en dos pasos`, detalle: 'Actívala en Mi cuenta para que nadie entre solo con la contraseña.', accion: 'cuenta' });
  }
  const cfgSim = await leerConfig(env);
  if (cfgSim.sim_activa === '1' && puede(yo, 'reportes')) {
    avisos.push({ id: 'simulacion', nivel: 'info', icono: '🧪', titulo: 'Simulación de compras prendida',
      detalle: `Se crean ventas de prueba cada ${cfgSim.sim_cada_min}–${cfgSim.sim_cada_max} min de ${cfgSim.sim_hora_inicio} a ${cfgSim.sim_hora_fin} h. Apágala o bórralas en Configuración.`, ruta: 'config' });
  }
  if (tg[0]?.bot && !tg[0].mios) {
    avisos.push({ id: 'telegram', nivel: 'info', icono: '📲', titulo: 'Vincula tu Telegram', detalle: `Recibe alertas y consulta ventas desde @${tg[0].bot}.`, accion: 'telegram' });
  }
  const orden = { alto: 0, medio: 1, info: 2 };
  return avisos.sort((a, b) => orden[a.nivel] - orden[b.nivel]);
}

/** Todo lo que necesita el panel de inicio en una sola llamada. */
export async function datosInicio(env, yo) {
  exigir(yo, 'reportes');
  const cfg = await leerConfig(env);
  const hoy = fechaLocal(cfg);
  const ayer = fechaLocal(cfg, -1);
  const off = `${offsetHoras(cfg)} hours`;
  const ra = rangoUtc(ayer, ayer, cfg);
  const r7 = rangoUtc(fechaLocal(cfg, -6), hoy, cfg);
  const db = env.DB;
  const [d, extra, avisos] = await Promise.all([
    datosDashboard(env, hoy, hoy),
    db.batch([
      db.prepare(`SELECT CAST(strftime('%H', fecha, ?) AS INTEGER) AS hora, SUM(total) AS ventas FROM ventas
        WHERE estado != 'cancelada' AND fecha >= ? AND fecha < ? GROUP BY hora`).bind(off, ra.ini, ra.fin),
      db.prepare(`SELECT v.id, datetime(v.fecha, ?) AS fecha, v.total, v.estado, v.articulos, u.nombre AS cajero, c.nombre AS cliente, t.caja,
          (SELECT metodo FROM pagos p WHERE p.venta_id = v.id ORDER BY monto DESC LIMIT 1) AS metodo
        FROM ventas v JOIN usuarios u ON u.id = v.usuario_id LEFT JOIN clientes c ON c.id = v.cliente_id LEFT JOIN turnos t ON t.id = v.turno_id
        ORDER BY v.id DESC LIMIT 8`).bind(off),
      db.prepare('SELECT t.*, u.nombre AS usuario FROM turnos t JOIN usuarios u ON u.id = t.usuario_id WHERE t.cerrado IS NULL ORDER BY t.caja'),
      db.prepare(`SELECT date(fecha, ?) AS dia, COUNT(*) AS tickets, SUM(total) AS ventas, SUM(total - costo_total) AS utilidad FROM ventas
        WHERE estado != 'cancelada' AND fecha >= ? AND fecha < ? GROUP BY dia`).bind(off, r7.ini, r7.fin),
    ]),
    calcularAvisos(env, yo),
  ]);
  const cajas = await Promise.all(extra[2].results.map(async (t) => {
    const r = await resumenTurno(env, t);
    return { caja: t.caja, usuario: t.usuario, abierto: t.abierto, ventas: r.ventas.total, tickets: r.ventas.tickets, efectivo: r.efectivo_esperado,
      billetes: r.cajon?.billetes ?? null, monedas: r.cajon?.monedas ?? null, retiro: r.cajon?.retiro?.monto ?? null };
  }));
  return {
    hoy, tienda: cfg.tienda_nombre, meta: Number(cfg.meta_diaria) || 0, kpis: d.kpis, por_hora: d.por_hora,
    por_hora_ayer: extra[0].results.map((x) => ({ hora: x.hora, ventas: r2(x.ventas) })), top: d.top_productos.slice(0, 5),
    por_metodo: d.por_metodo, ultimas: extra[1].results, cajas, avisos, bajo_stock: d.bajo_stock.slice(0, 6),
    // Últimos 7 días completos (los días sin ventas van en 0) para las mini gráficas.
    semana: Array.from({ length: 7 }, (_, i) => {
      const dia = fechaLocal(cfg, i - 6);
      const f = extra[3].results.find((x) => x.dia === dia);
      return { dia, ventas: r2(f?.ventas || 0), tickets: f?.tickets || 0, utilidad: r2(f?.utilidad || 0) };
    }),
  };
}

