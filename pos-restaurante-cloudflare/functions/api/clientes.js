import { requireSession } from "../_shared/auth.js";
import { json } from "../_shared/http.js";

// Lista y busca clientes guardados a partir del historial de órdenes.
// Cada cliente se identifica por teléfono (clave natural usada en el checkout).
export async function onRequestGet({ request, env }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para consultar los clientes." }, 401);
  }

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
  let limite = Number(url.searchParams.get("limite") || 20);
  let offset = Number(url.searchParams.get("offset") || 0);
  if (!Number.isFinite(limite) || limite < 1 || limite > 100) limite = 20;
  if (!Number.isFinite(offset) || offset < 0) offset = 0;

  const like = `%${q}%`;

  try {
    const [listado, total] = await Promise.all([
      env.DB.prepare(
        `SELECT id, nombre, telefono, correo, direccion, primera_compra, ultima_compra, pedidos_total, gastado_total
         FROM clientes
         WHERE nombre LIKE ? OR telefono LIKE ? OR correo LIKE ?
         ORDER BY ultima_compra DESC
         LIMIT ? OFFSET ?`,
      ).bind(like, like, like, limite, offset).all(),
      env.DB.prepare(
        `SELECT COUNT(*) AS total FROM clientes WHERE nombre LIKE ? OR telefono LIKE ? OR correo LIKE ?`,
      ).bind(like, like, like).first(),
    ]);

    return json({ clientes: listado.results, total: total.total, limite, offset });
  } catch (error) {
    console.error("No fue posible consultar los clientes.", error);
    return json({ error: "No se pudieron consultar los clientes." }, 500);
  }
}
