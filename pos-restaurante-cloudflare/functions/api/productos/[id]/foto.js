import { requireSession } from "../../../_shared/auth.js";
import { invalid, json, readJson } from "../../../_shared/http.js";
import { parseProductoId } from "../../../_shared/productos.js";

// Foto de un producto subida desde el panel. El navegador la reduce antes de
// enviarla; aquí se valida el tipo real (bytes mágicos) y el tamaño.
const MAX_BYTES = 350_000;
const FIRMAS = {
  "image/webp": (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/png": (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
};

function decodificar(base64) {
  try {
    return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function onRequestGet({ request, env, params }) {
  const id = parseProductoId(params.id);
  if (id === null) return json({ error: "Producto inválido." }, 404);
  try {
    const foto = await env.DB.prepare(`SELECT mime, datos, version FROM fotos_producto WHERE producto_id = ?`).bind(id).first();
    if (!foto) return json({ error: "Este producto no tiene foto." }, 404);
    const etag = `"${foto.version}"`;
    const cabeceras = {
      "Content-Type": foto.mime,
      ETag: etag,
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    };
    if (request.headers.get("If-None-Match") === etag) return new Response(null, { status: 304, headers: cabeceras });
    return new Response(decodificar(foto.datos), { headers: cabeceras });
  } catch (error) {
    console.error("No fue posible leer la foto.", error);
    return json({ error: "No se pudo leer la foto." }, 500);
  }
}

export async function onRequestPut({ request, env, params }) {
  if (!(await requireSession(request, env))) return json({ error: "Inicia sesión para subir fotos." }, 401);
  const id = parseProductoId(params.id);
  if (id === null) return invalid("Producto inválido.");

  let body;
  try {
    body = await readJson(request, Math.ceil(MAX_BYTES * 1.4) + 1024);
  } catch {
    return invalid("La foto es demasiado grande o no es válida (máximo 340 KB ya reducida).");
  }
  const mime = body?.mime;
  const datos = typeof body?.datos === "string" ? body.datos : "";
  if (!FIRMAS[mime]) return invalid("Solo se aceptan fotos WebP, JPEG o PNG.");
  const bytes = decodificar(datos);
  if (!bytes || bytes.length < 16 || bytes.length > MAX_BYTES) return invalid("La foto no es válida o pesa demasiado.");
  if (!FIRMAS[mime](bytes)) return invalid("El archivo no coincide con el tipo de imagen indicado.");

  try {
    const existe = await env.DB.prepare(`SELECT id FROM productos WHERE id = ?`).bind(id).first();
    if (!existe) return json({ error: "No se encontró el producto." }, 404);
    const version = crypto.randomUUID().slice(0, 8);
    await env.DB.prepare(
      `INSERT INTO fotos_producto (producto_id, mime, datos, version) VALUES (?, ?, ?, ?)
       ON CONFLICT(producto_id) DO UPDATE SET mime = excluded.mime, datos = excluded.datos, version = excluded.version`,
    ).bind(id, mime, datos, version).run();
    return json({ ok: true, foto: version });
  } catch (error) {
    console.error("No fue posible guardar la foto.", error);
    return json({ error: "No se pudo guardar la foto." }, 500);
  }
}

export async function onRequestDelete({ request, env, params }) {
  if (!(await requireSession(request, env))) return json({ error: "Inicia sesión para quitar fotos." }, 401);
  const id = parseProductoId(params.id);
  if (id === null) return invalid("Producto inválido.");
  try {
    await env.DB.prepare(`DELETE FROM fotos_producto WHERE producto_id = ?`).bind(id).run();
    return json({ ok: true });
  } catch (error) {
    console.error("No fue posible quitar la foto.", error);
    return json({ error: "No se pudo quitar la foto." }, 500);
  }
}
