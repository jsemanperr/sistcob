import { requireSession } from "../_shared/auth.js";
import { intParam, json } from "../_shared/http.js";

// Lista y busca clientes guardados a partir del historial de órdenes.
// Cada cliente se identifica por teléfono (clave natural usada en el checkout).
export async function onRequestGet({ request, env }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para consultar los clientes." }, 401);
  }

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
  const limite = intParam(url, "limite", 20, 1, 100);
  const offset = intParam(url, "offset", 0, 0, 1_000_000);

  // Escapa los comodines de LIKE para que "%" o "_" se busquen literalmente.
  const like = `%${q.replace(/[\\%_]/gu, (c) => `\\${c}`)}%`;
  const where = `WHERE nombre LIKE ?1 ESCAPE '\\' OR telefono LIKE ?1 ESCAPE '\\' OR correo LIKE ?1 ESCAPE '\\'`;

  try {
    const [listado, total] = await Promise.all([
      env.DB.prepare(
        `SELECT id, nombre, telefono, correo, direccion, primera_compra, ultima_compra, pedidos_total, gastado_total
         FROM clientes
         ${where}
         ORDER BY ultima_compra DESC
         LIMIT ?2 OFFSET ?3`,
      ).bind(like, limite, offset).all(),
      env.DB.prepare(`SELECT COUNT(*) AS total FROM clientes ${where}`).bind(like).first(),
    ]);

    return json({ clientes: listado.results, total: total.total, limite, offset });
  } catch (error) {
    console.error("No fue posible consultar los clientes.", error);
    return json({ error: "No se pudieron consultar los clientes." }, 500);
  }
}
