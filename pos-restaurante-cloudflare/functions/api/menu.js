import { json } from "../_shared/http.js";

export async function onRequestGet({ env }) {
  try {
    const iva = Number(env.IVA_RATE ?? "0.16");
    if (!Number.isFinite(iva) || iva < 0 || iva > 0.25) {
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
      modificadores: JSON.parse(row.modificadores_disponibles),
    }));
    return json({
      productos,
      configuracion: {
        iva,
        nombre_tienda: env.STORE_NAME || "Hamburguesas & Alitas",
        zona_horaria: "America/Mexico_City",
      },
    });
  } catch (error) {
    console.error("No fue posible consultar el menú.", error);
    return json({ error: "No se pudo cargar el menú." }, 500);
  }
}
