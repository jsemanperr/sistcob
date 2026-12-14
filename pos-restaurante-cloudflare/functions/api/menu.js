import { TIME_ZONE, ivaRate, json, parseJsonArray } from "../_shared/http.js";
import { COLUMNAS_PRODUCTO, productoApi } from "../_shared/productos.js";

export async function onRequestGet({ env }) {
  try {
    const iva = ivaRate(env);
    if (iva === null) {
      console.error("IVA_RATE debe ser un número entre 0 y 0.25.");
      return json({ error: "La configuración de impuestos no es válida." }, 500);
    }

    const result = await env.DB.prepare(
      `SELECT ${COLUMNAS_PRODUCTO}
       FROM productos p LEFT JOIN fotos_producto f ON f.producto_id = p.id
       WHERE p.activo = 1
       ORDER BY p.categoria, p.nombre`,
    ).all();

    const productos = result.results.map((row) => {
      const { activo, ...producto } = productoApi(row, parseJsonArray);
      return producto;
    });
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
