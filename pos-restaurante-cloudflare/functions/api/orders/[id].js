import { requireSession } from "../../_shared/auth.js";
import { json, readJson } from "../../_shared/http.js";

export async function onRequestGet({ request, env, params }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para consultar la orden." }, 401);
  }

  try {
    const orden = await env.DB.prepare(
      `SELECT id, fecha, enviado_en, subtotal, impuesto, total, cliente_nombre,
              cliente_telefono, cliente_correo, cliente_direccion, origen, metodo_pago, estado, codigo_recogida
       FROM ordenes
       WHERE id = ?`,
    ).bind(params.id).first();

    if (!orden) return json({ error: "No se encontró la orden." }, 404);

    const detalle = await env.DB.prepare(
      `SELECT producto_id, nombre_producto AS nombre, cantidad, precio_unitario,
              subtotal, modificadores_seleccionados
       FROM detalle_orden
       WHERE orden_id = ?
       ORDER BY id`,
    ).bind(params.id).all();

    return json({
      orden: {
        ...orden,
        productos: detalle.results.map((linea) => ({
          ...linea,
          modificadores: JSON.parse(linea.modificadores_seleccionados),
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
    const orden = await env.DB.prepare(`SELECT estado FROM ordenes WHERE id = ?`)
      .bind(params.id)
      .first();
    if (!orden) return json({ error: "No se encontró la orden." }, 404);
    if (orden.estado === "cancelado") {
      return json({ ok: true, estado: "cancelado" });
    }

    await env.DB.prepare(`UPDATE ordenes SET estado = 'cancelado' WHERE id = ?`)
      .bind(params.id)
      .run();
    return json({ ok: true, estado: "cancelado" });
  } catch (error) {
    console.error("No fue posible cancelar la orden.", error);
    return json({ error: "No se pudo cancelar la orden." }, 500);
  }
}
