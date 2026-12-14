import { requireSession } from "../../_shared/auth.js";
import { json, parseJsonArray, readJson } from "../../_shared/http.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export async function onRequestGet({ request, env, params }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para consultar la orden." }, 401);
  }
  if (!UUID.test(String(params.id))) return json({ error: "No se encontró la orden." }, 404);

  try {
    const [orden, detalle] = await Promise.all([
      env.DB.prepare(
        `SELECT id, fecha, enviado_en, subtotal, impuesto, total, cliente_nombre,
                cliente_telefono, cliente_correo, cliente_direccion, origen, metodo_pago, estado, codigo_recogida,
                tipo_servicio, mesa, notas, descuento, motivo_descuento, propina, estado_cocina
         FROM ordenes
         WHERE id = ?`,
      ).bind(params.id).first(),
      env.DB.prepare(
        `SELECT producto_id, nombre_producto AS nombre, cantidad, precio_unitario,
                subtotal, modificadores_seleccionados
         FROM detalle_orden
         WHERE orden_id = ?
         ORDER BY id`,
      ).bind(params.id).all(),
    ]);

    if (!orden) return json({ error: "No se encontró la orden." }, 404);

    return json({
      orden: {
        ...orden,
        productos: detalle.results.map(({ modificadores_seleccionados, ...linea }) => ({
          ...linea,
          modificadores: parseJsonArray(modificadores_seleccionados),
        })),
      },
    });
  } catch (error) {
    console.error("No fue posible consultar el detalle de la orden.", error);
    return json({ error: "No se pudo consultar la orden." }, 500);
  }
}

export async function onRequestPatch({ request, env, params }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para modificar la orden." }, 401);
  }
  if (!UUID.test(String(params.id))) return json({ error: "No se encontró la orden." }, 404);

  let body;
  try {
    body = await readJson(request, 512);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) {
      return json({ error: "Solicitud inválida." }, 400);
    }
    console.error("No fue posible leer la solicitud de cancelación.", error);
    return json({ error: "No se pudo leer la solicitud." }, 500);
  }

  if (!body || body.estado !== "cancelado") {
    return json({ error: "Solo se permite cancelar una orden desde aquí." }, 400);
  }

  try {
    // El cambio de estado y el ajuste del historial del cliente van en el
    // mismo batch (transacción). La condición `estado != 'cancelado'` hace que
    // dos cancelaciones simultáneas no descuenten dos veces al cliente: el
    // UPDATE de clientes solo actúa si este batch fue el que canceló la orden
    // (changes() del UPDATE anterior).
    const [cancelacion] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE ordenes SET estado = 'cancelado' WHERE id = ? AND estado != 'cancelado'`,
      ).bind(params.id),
      env.DB.prepare(
        `UPDATE clientes
         SET pedidos_total = MAX(0, pedidos_total - 1),
             gastado_total = MAX(0, ROUND(gastado_total - (SELECT total FROM ordenes WHERE id = ?1), 2))
         WHERE changes() = 1
           AND telefono = (SELECT cliente_telefono FROM ordenes WHERE id = ?1)`,
      ).bind(params.id),
    ]);

    if (cancelacion.meta.changes === 0) {
      const existe = await env.DB.prepare(`SELECT estado FROM ordenes WHERE id = ?`)
        .bind(params.id)
        .first();
      if (!existe) return json({ error: "No se encontró la orden." }, 404);
    }
    return json({ ok: true, estado: "cancelado" });
  } catch (error) {
    console.error("No fue posible cancelar la orden.", error);
    return json({ error: "No se pudo cancelar la orden." }, 500);
  }
}
