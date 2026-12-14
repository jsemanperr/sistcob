import { json } from "../_shared/http.js";

// Pantalla pública para clientes ("tu pedido está listo"). Solo expone el
// código de recogida y la inicial del nombre: nada de teléfonos ni montos.
export async function onRequestGet({ env }) {
  try {
    const { results } = await env.DB.prepare(
      `SELECT codigo_recogida, cliente_nombre, estado_cocina, tipo_servicio, mesa
       FROM ordenes
       WHERE estado != 'cancelado'
         AND estado_cocina IN ('nueva', 'preparando', 'lista')
         AND fecha >= datetime('now', '-6 hours')
       ORDER BY COALESCE(lista_en, fecha) DESC
       LIMIT 40`,
    ).all();
    const tarjeta = (o) => ({
      codigo: o.codigo_recogida,
      inicial: `${String(o.cliente_nombre || "").trim().slice(0, 1).toUpperCase()}.`,
      mesa: o.tipo_servicio === "Comer aquí" ? o.mesa : null,
    });
    return json(
      {
        tienda: env.STORE_NAME || "Hamburguesas y Alitas",
        preparando: results.filter((o) => o.estado_cocina !== "lista").map(tarjeta),
        listos: results.filter((o) => o.estado_cocina === "lista").map(tarjeta),
      },
      200,
      { "Cache-Control": "no-store" },
    );
  } catch (error) {
    console.error("No fue posible consultar la pantalla.", error);
    return json({ error: "No se pudo cargar la pantalla." }, 500);
  }
}
