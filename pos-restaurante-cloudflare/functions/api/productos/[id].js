import { requireSession } from "../../_shared/auth.js";
import { json, readJson } from "../../_shared/http.js";

function invalid(message) {
  return json({ error: message }, 400);
}

function parseModificadores(valor) {
  if (!Array.isArray(valor)) return null;
  if (valor.length > 12) return null;
  const limpios = [];
  for (const item of valor) {
    if (typeof item !== "string") return null;
    const texto = item.trim();
    if (!texto || texto.length > 60) return null;
    limpios.push(texto);
  }
  return [...new Set(limpios)];
}

export async function onRequestPut({ request, env, params }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para editar productos." }, 401);
  }

  const id = Number(params.id);
  if (!Number.isSafeInteger(id) || id < 1) return invalid("Producto inválido.");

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

  const nombre = typeof body?.nombre === "string" ? body.nombre.trim() : "";
  const categoria = typeof body?.categoria === "string" ? body.categoria.trim() : "";
  const precio = Number(body?.precio);
  const modificadores = parseModificadores(body?.modificadores ?? []);
  const activo = body?.activo === false ? 0 : 1;

  if (nombre.length < 2 || nombre.length > 100) return invalid("Escribe un nombre válido (2-100 caracteres).");
  if (categoria.length < 2 || categoria.length > 60) return invalid("Escribe una categoría válida.");
  if (!Number.isFinite(precio) || precio < 0 || precio > 100_000) return invalid("El precio no es válido.");
  if (!modificadores) return invalid("Los modificadores no son válidos.");

  try {
    const existente = await env.DB.prepare(`SELECT id FROM productos WHERE id = ?`).bind(id).first();
    if (!existente) return json({ error: "No se encontró el producto." }, 404);

    await env.DB.prepare(
      `UPDATE productos
       SET nombre = ?, precio = ?, categoria = ?, modificadores_disponibles = ?, activo = ?
       WHERE id = ?`,
    ).bind(nombre, precio, categoria, JSON.stringify(modificadores), activo, id).run();

    return json({ producto: { id, nombre, precio, categoria, modificadores, activo: Boolean(activo) } });
  } catch (error) {
    console.error("No fue posible actualizar el producto.", error);
    return json({ error: "No se pudo actualizar el producto." }, 500);
  }
}

// Baja lógica: desactiva el producto en lugar de borrarlo, porque las órdenes
// guardadas referencian su id y no deben perder datos históricos.
export async function onRequestDelete({ request, env, params }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para eliminar productos." }, 401);
  }

  const id = Number(params.id);
  if (!Number.isSafeInteger(id) || id < 1) return invalid("Producto inválido.");

  try {
    const existente = await env.DB.prepare(`SELECT id FROM productos WHERE id = ?`).bind(id).first();
    if (!existente) return json({ error: "No se encontró el producto." }, 404);

    await env.DB.prepare(`UPDATE productos SET activo = 0 WHERE id = ?`).bind(id).run();
    return json({ ok: true });
  } catch (error) {
    console.error("No fue posible desactivar el producto.", error);
    return json({ error: "No se pudo desactivar el producto." }, 500);
  }
}
