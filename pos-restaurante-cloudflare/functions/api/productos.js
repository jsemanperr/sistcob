import { requireSession } from "../_shared/auth.js";
import { invalid, json, parseJsonArray, readJson } from "../_shared/http.js";
import { COLUMNAS_PRODUCTO, productoApi, validarProducto } from "../_shared/productos.js";

// Lista todos los productos (activos e inactivos) para administrarlos desde
// el panel. El menú público (/api/menu) solo expone los productos activos.
export async function onRequestGet({ request, env }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para consultar los productos." }, 401);
  }

  try {
    const result = await env.DB.prepare(
      `SELECT ${COLUMNAS_PRODUCTO}
       FROM productos p LEFT JOIN fotos_producto f ON f.producto_id = p.id
       ORDER BY p.activo DESC, p.categoria, p.nombre`,
    ).all();

    const productos = result.results.map((fila) => productoApi(fila, parseJsonArray));
    return json({ productos });
  } catch (error) {
    console.error("No fue posible consultar los productos.", error);
    return json({ error: "No se pudieron consultar los productos." }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para crear productos." }, 401);
  }

  let body;
  try {
    body = await readJson(request);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) {
      return invalid("El contenido del producto no es válido.");
    }
    console.error("No fue posible leer el producto.", error);
    return json({ error: "No se pudo leer el producto." }, 500);
  }

  const { error, producto } = validarProducto(body);
  if (error) return invalid(error);

  try {
    const result = await env.DB.prepare(
      `INSERT INTO productos (nombre, precio, categoria, modificadores_disponibles, activo, agotado, imagen, descripcion)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        producto.nombre,
        producto.precio,
        producto.categoria,
        JSON.stringify(producto.modificadores),
        producto.activo ? 1 : 0,
        producto.agotado ? 1 : 0,
        producto.imagen,
        producto.descripcion,
      )
      .run();

    return json({ producto: { id: result.meta.last_row_id, ...producto } }, 201);
  } catch (err) {
    console.error("No fue posible crear el producto.", err);
    return json({ error: "No se pudo crear el producto." }, 500);
  }
}
