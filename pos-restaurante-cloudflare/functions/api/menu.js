import { TIME_ZONE, ivaRate, json, parseJsonArray } from "../_shared/http.js";

export async function onRequestGet({ env }) {
  try {
    const iva = ivaRate(env);
    if (iva === null) {
      console.error("IVA_RATE debe ser un número entre 0 y 0.25.");
      return json({ error: "La configuración de impuestos no es válida." }, 500);
    }

    const result = await env.DB.prepare(
      `SELECT id, nombre, precio, categoria, modificadores_disponibles
       FROM productos
       WHERE activo = 1
       ORDER BY categoria, nombre`,
    ).all();

    const productos = result.results.map((row) => ({
      id: row.id,
      nombre: row.nombre,
      precio: Number(row.precio),
      categoria: row.categoria,
      modificadores: parseJsonArray(row.modificadores_disponibles),
    }));
    return json({
      productos,
      configuracion: {
        iva,
        nombre_tienda: env.STORE_NAME || "Hamburguesas y Alitas",
        zona_horaria: TIME_ZONE,
      },
    });
  } catch (error) {
    console.error("No fue posible consultar el menú.", error);
    return json({ error: "No se pudo cargar el menú." }, 500);
  }
}
