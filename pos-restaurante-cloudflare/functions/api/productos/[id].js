import { requireSession } from "../../_shared/auth.js";
import { invalid, json, readJson } from "../../_shared/http.js";
import { parseProductoId, validarProducto } from "../../_shared/productos.js";

export async function onRequestPut({ request, env, params }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para editar productos." }, 401);
  }

  const id = parseProductoId(params.id);
  if (id === null) return invalid("Producto inválido.");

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
      `UPDATE productos
       SET nombre = ?, precio = ?, categoria = ?, modificadores_disponibles = ?, activo = ?,
           agotado = ?, imagen = ?, descripcion = ?
       WHERE id = ?`,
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
        id,
      )
      .run();
    if (result.meta.changes === 0) return json({ error: "No se encontró el producto." }, 404);

    return json({ producto: { id, ...producto } });
  } catch (err) {
    console.error("No fue posible actualizar el producto.", err);
    return json({ error: "No se pudo actualizar el producto." }, 500);
  }
}

// Baja lógica: desactiva el producto en lugar de borrarlo, porque las órdenes
// guardadas referencian su id y no deben perder datos históricos.
export async function onRequestDelete({ request, env, params }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para desactivar productos." }, 401);
  }

  const id = parseProductoId(params.id);
  if (id === null) return invalid("Producto inválido.");

  try {
    const result = await env.DB.prepare(`UPDATE productos SET activo = 0 WHERE id = ?`).bind(id).run();
    if (result.meta.changes === 0) return json({ error: "No se encontró el producto." }, 404);
    return json({ ok: true });
  } catch (error) {
    console.error("No fue posible desactivar el producto.", error);
    return json({ error: "No se pudo desactivar el producto." }, 500);
  }
}
