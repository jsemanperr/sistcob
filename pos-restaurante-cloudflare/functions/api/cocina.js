import { requireSession } from "../_shared/auth.js";
import { SQL_LOCAL_OFFSET as TZ, json, parseJsonArray } from "../_shared/http.js";

// Comandas activas para la pantalla de cocina (KDS): nuevas, en preparación y
// listas, más las entregadas en los últimos 20 minutos para poder regresarlas.
export async function onRequestGet({ request, env }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para ver la cocina." }, 401);
  }
  try {
    const [ordenes, tiempos] = await Promise.all([
      env.DB.prepare(
        `SELECT id, fecha, codigo_recogida, cliente_nombre, tipo_servicio, mesa, notas, origen,
                estado_cocina, cocina_inicio, lista_en, entregada_en, simulada
         FROM ordenes
         WHERE estado != 'cancelado'
           AND fecha >= datetime('now', '-1 day')
           AND (estado_cocina IN ('nueva', 'preparando', 'lista')
                OR (estado_cocina = 'entregada' AND entregada_en >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-20 minutes')))
         ORDER BY fecha ASC
         LIMIT 80`,
      ).all(),
      env.DB.prepare(
        `SELECT COUNT(*) AS listas,
                ROUND(AVG((julianday(lista_en) - julianday(fecha)) * 1440), 1) AS minutos
         FROM ordenes
         WHERE lista_en IS NOT NULL AND estado != 'cancelado'
           AND fecha >= datetime('now', '-2 days')
           AND date(fecha, '${TZ}') = date('now', '${TZ}')`,
      ).first(),
    ]);
    const ids = ordenes.results.map((o) => o.id);
    let detalle = [];
    if (ids.length) {
      ({ results: detalle } = await env.DB.prepare(
        `SELECT orden_id, nombre_producto AS nombre, cantidad, modificadores_seleccionados
         FROM detalle_orden WHERE orden_id IN (${ids.map(() => "?").join(", ")}) ORDER BY id`,
      ).bind(...ids).all());
    }
    const porOrden = new Map(ids.map((id) => [id, []]));
    for (const d of detalle) {
      porOrden.get(d.orden_id)?.push({ nombre: d.nombre, cantidad: d.cantidad, modificadores: parseJsonArray(d.modificadores_seleccionados) });
    }
    return json({
      ahora: new Date().toISOString(),
      ordenes: ordenes.results.map((o) => ({ ...o, productos: porOrden.get(o.id) || [] })),
      hoy: { listas: tiempos?.listas || 0, minutos_promedio: tiempos?.minutos ?? null },
    });
  } catch (error) {
    console.error("No fue posible consultar la cocina.", error);
    return json({ error: "No se pudo consultar la cocina." }, 500);
  }
}
