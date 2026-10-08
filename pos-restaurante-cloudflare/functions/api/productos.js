import { requireSession } from "../_shared/auth.js";
import { json, readJson } from "../_shared/http.js";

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

// Lista todos los productos (activos e inactivos) para administrarlos desde
// el panel. El menú público (/api/menu) solo expone los productos activos.
export async function onRequestGet({ request, env }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para consultar los productos." }, 401);
  }

  try {
    const result = await env.DB.prepare(
      `SELECT id, nombre, precio, categoria, modificadores_disponibles, activo
       FROM productos
       ORDER BY categoria, nombre`,
    ).all();

    const productos = result.results.map((fila) => ({
      id: fila.id,
      nombre: fila.nombre,
      precio: Number(fila.precio),
      categoria: fila.categoria,
      modificadores: JSON.parse(fila.modificadores_disponibles),
      activo: Boolean(fila.activo),
    }));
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

  const nombre = typeof body?.nombre === "string" ? body.nombre.trim() : "";
  const categoria = typeof body?.categoria === "string" ? body.categoria.trim() : "";
  const precio = Number(body?.precio);
  const modificadores = parseModificadores(body?.modificadores ?? []);

  if (nombre.length < 2 || nombre.length > 100) return invalid("Escribe un nombre válido (2-100 caracteres).");
  if (categoria.length < 2 || categoria.length > 60) return invalid("Escribe una categoría válida.");
  if (!Number.isFinite(precio) || precio < 0 || precio > 100_000) return invalid("El precio no es válido.");
  if (!modificadores) return invalid("Los modificadores no son válidos.");

  try {
    const result = await env.DB.prepare(
      `INSERT INTO productos (nombre, precio, categoria, modificadores_disponibles, activo)
       VALUES (?, ?, ?, ?, 1)`,
    ).bind(nombre, precio, categoria, JSON.stringify(modificadores)).run();

    return json(
      {
        producto: {
          id: result.meta.last_row_id,
          nombre,
          precio,
          categoria,
          modificadores,
          activo: true,
        },
      },
      201,
    );
  } catch (error) {
    console.error("No fue posible crear el producto.", error);
    return json({ error: "No se pudo crear el producto." }, 500);
  }
}
