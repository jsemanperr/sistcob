import { requireSession } from "../_shared/auth.js";
import { json } from "../_shared/http.js";

// Agrega las métricas del panel: ventas de los últimos 7 días, productos más
// vendidos, ventas por método de pago y totales de hoy/del mes. Todo excluye
// las órdenes canceladas para no inflar los reportes.
export async function onRequestGet({ request, env }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para consultar los reportes." }, 401);
  }

  try {
    const [porDia, topProductos, porMetodo, totalHoy, totalMes] = await Promise.all([
      env.DB.prepare(
        `SELECT date(fecha) AS dia, SUM(total) AS total, COUNT(*) AS pedidos
         FROM ordenes
         WHERE estado != 'cancelado' AND fecha >= datetime('now', '-6 days', 'start of day')
         GROUP BY dia
         ORDER BY dia ASC`,
      ).all(),
      env.DB.prepare(
        `SELECT d.nombre_producto AS nombre, SUM(d.cantidad) AS cantidad, SUM(d.subtotal) AS total
         FROM detalle_orden d
         JOIN ordenes o ON o.id = d.orden_id
         WHERE o.estado != 'cancelado'
         GROUP BY d.producto_id, d.nombre_producto
         ORDER BY cantidad DESC
         LIMIT 5`,
      ).all(),
      env.DB.prepare(
        `SELECT metodo_pago, SUM(total) AS total, COUNT(*) AS pedidos
         FROM ordenes
         WHERE estado != 'cancelado'
         GROUP BY metodo_pago
         ORDER BY total DESC`,
      ).all(),
      env.DB.prepare(
        `SELECT COALESCE(SUM(total), 0) AS total, COUNT(*) AS pedidos
         FROM ordenes
         WHERE estado != 'cancelado' AND date(fecha) = date('now')`,
      ).first(),
      env.DB.prepare(
        `SELECT COALESCE(SUM(total), 0) AS total, COUNT(*) AS pedidos
         FROM ordenes
         WHERE estado != 'cancelado' AND strftime('%Y-%m', fecha) = strftime('%Y-%m', 'now')`,
      ).first(),
    ]);

    return json({
      por_dia: porDia.results,
      top_productos: topProductos.results,
      por_metodo: porMetodo.results,
      total_hoy: totalHoy,
      total_mes: totalMes,
    });
  } catch (error) {
    console.error("No fue posible generar los reportes.", error);
    return json({ error: "No se pudieron generar los reportes." }, 500);
  }
}
