import { requireSession } from "../_shared/auth.js";
import { SQL_LOCAL_OFFSET as TZ, json } from "../_shared/http.js";

// Agrega las métricas del panel: ventas de los últimos 7 días, productos más
// vendidos, ventas por método de pago y totales de hoy/del mes. Todo excluye
// las órdenes canceladas y se agrupa por día en hora local (CDMX), no en UTC,
// para que una venta de las 7 p.m. no aparezca en el día siguiente.
export async function onRequestGet({ request, env }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para consultar los reportes." }, 401);
  }

  try {
    const [porDia, topProductos, porMetodo, totalHoy, totalMes, hoyLocal, porHora, porOrigen, totalAyer, extrasHoy, porTipo] = await Promise.all([
      env.DB.prepare(
        `SELECT date(fecha, '${TZ}') AS dia, ROUND(SUM(total - propina), 2) AS total, COUNT(*) AS pedidos
         FROM ordenes
         WHERE estado != 'cancelado'
           AND fecha >= datetime('now', '-8 days')
           AND date(fecha, '${TZ}') >= date('now', '${TZ}', '-6 days')
         GROUP BY dia
         ORDER BY dia ASC`,
      ).all(),
      env.DB.prepare(
        `SELECT d.nombre_producto AS nombre, SUM(d.cantidad) AS cantidad, ROUND(SUM(d.subtotal), 2) AS total,
                d.producto_id, MAX(p.imagen) AS imagen, MAX(f.version) AS foto
         FROM detalle_orden d
         JOIN ordenes o ON o.id = d.orden_id
         LEFT JOIN productos p ON p.id = d.producto_id
         LEFT JOIN fotos_producto f ON f.producto_id = d.producto_id
         WHERE o.estado != 'cancelado'
         GROUP BY d.producto_id, d.nombre_producto
         ORDER BY cantidad DESC, total DESC
         LIMIT 5`,
      ).all(),
      env.DB.prepare(
        `SELECT metodo_pago, ROUND(SUM(total - propina), 2) AS total, COUNT(*) AS pedidos
         FROM ordenes
         WHERE estado != 'cancelado'
         GROUP BY metodo_pago
         ORDER BY total DESC`,
      ).all(),
      env.DB.prepare(
        `SELECT ROUND(COALESCE(SUM(total - propina), 0), 2) AS total, COUNT(*) AS pedidos
         FROM ordenes
         WHERE estado != 'cancelado'
           AND fecha >= datetime('now', '-2 days')
           AND date(fecha, '${TZ}') = date('now', '${TZ}')`,
      ).first(),
      env.DB.prepare(
        `SELECT ROUND(COALESCE(SUM(total - propina), 0), 2) AS total, COUNT(*) AS pedidos
         FROM ordenes
         WHERE estado != 'cancelado'
           AND fecha >= datetime('now', '-32 days')
           AND strftime('%Y-%m', fecha, '${TZ}') = strftime('%Y-%m', 'now', '${TZ}')`,
      ).first(),
      env.DB.prepare(`SELECT date('now', '${TZ}') AS hoy, CAST(strftime('%H', 'now', '${TZ}') AS INTEGER) AS hora`).first(),
      // Ventas por hora local de hoy y de ayer (para comparar el ritmo del día).
      env.DB.prepare(
        `SELECT CASE WHEN date(fecha, '${TZ}') = date('now', '${TZ}') THEN 'hoy' ELSE 'ayer' END AS dia,
                CAST(strftime('%H', fecha, '${TZ}') AS INTEGER) AS hora,
                ROUND(SUM(total - propina), 2) AS total, COUNT(*) AS pedidos
         FROM ordenes
         WHERE estado != 'cancelado'
           AND fecha >= datetime('now', '-3 days')
           AND date(fecha, '${TZ}') >= date('now', '${TZ}', '-1 day')
         GROUP BY dia, hora`,
      ).all(),
      env.DB.prepare(
        `SELECT origen, ROUND(SUM(total - propina), 2) AS total, COUNT(*) AS pedidos
         FROM ordenes
         WHERE estado != 'cancelado' AND fecha >= datetime('now', '-30 days')
         GROUP BY origen
         ORDER BY total DESC`,
      ).all(),
      // Ayer completo y ayer hasta esta misma hora.
      env.DB.prepare(
        `SELECT ROUND(COALESCE(SUM(total - propina), 0), 2) AS total, COUNT(*) AS pedidos,
                ROUND(COALESCE(SUM(CASE WHEN time(fecha, '${TZ}') <= time('now', '${TZ}') THEN total - propina END), 0), 2) AS a_esta_hora
         FROM ordenes
         WHERE estado != 'cancelado'
           AND fecha >= datetime('now', '-3 days')
           AND date(fecha, '${TZ}') = date('now', '${TZ}', '-1 day')`,
      ).first(),
      // Propinas, descuentos y tiempo de cocina de hoy.
      env.DB.prepare(
        `SELECT ROUND(COALESCE(SUM(propina), 0), 2) AS propinas,
                ROUND(COALESCE(SUM(descuento), 0), 2) AS descuentos,
                ROUND(AVG(CASE WHEN lista_en IS NOT NULL THEN (julianday(lista_en) - julianday(fecha)) * 1440 END), 1) AS minutos_cocina,
                SUM(CASE WHEN estado_cocina IN ('nueva', 'preparando') THEN 1 ELSE 0 END) AS en_cocina
         FROM ordenes
         WHERE estado != 'cancelado'
           AND fecha >= datetime('now', '-2 days')
           AND date(fecha, '${TZ}') = date('now', '${TZ}')`,
      ).first(),
      env.DB.prepare(
        `SELECT tipo_servicio, ROUND(SUM(total - propina), 2) AS total, COUNT(*) AS pedidos
         FROM ordenes
         WHERE estado != 'cancelado' AND fecha >= datetime('now', '-30 days')
         GROUP BY tipo_servicio
         ORDER BY total DESC`,
      ).all(),
    ]);

    // Rellena los días sin ventas para que la gráfica muestre siempre 7 barras.
    const ventasPorDia = new Map(porDia.results.map((fila) => [fila.dia, fila]));
    const dias = [];
    const hoy = new Date(`${hoyLocal.hoy}T00:00:00Z`);
    for (let atras = 6; atras >= 0; atras -= 1) {
      const dia = new Date(hoy.getTime() - atras * 86_400_000).toISOString().slice(0, 10);
      dias.push(ventasPorDia.get(dia) ?? { dia, total: 0, pedidos: 0 });
    }

    return json({
      por_dia: dias,
      top_productos: topProductos.results,
      por_metodo: porMetodo.results,
      total_hoy: totalHoy,
      total_mes: totalMes,
      total_ayer: totalAyer,
      hora_actual: hoyLocal.hora,
      por_hora: porHora.results,
      por_origen: porOrigen.results,
      por_tipo: porTipo.results,
      extras_hoy: extrasHoy,
    });
  } catch (error) {
    console.error("No fue posible generar los reportes.", error);
    return json({ error: "No se pudieron generar los reportes." }, 500);
  }
}
