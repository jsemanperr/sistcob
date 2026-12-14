import { requireSession } from "../../_shared/auth.js";
import { json, readJson } from "../../_shared/http.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
// Columna de hora que se llena al entrar a cada estado (solo la primera vez).
const MARCA = { preparando: "cocina_inicio", lista: "lista_en", entregada: "entregada_en" };

export async function onRequestPatch({ request, env, params }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para mover comandas." }, 401);
  }
  if (!UUID.test(String(params.id))) return json({ error: "No se encontró la orden." }, 404);
  let body;
  try {
    body = await readJson(request, 256);
  } catch {
    return json({ error: "Solicitud inválida." }, 400);
  }
  const estado = body?.estado_cocina;
  if (!["nueva", "preparando", "lista", "entregada"].includes(estado)) {
    return json({ error: "Estado de cocina inválido." }, 400);
  }
  try {
    const ahora = new Date().toISOString();
    const columna = MARCA[estado];
    const result = await env.DB.prepare(
      `UPDATE ordenes
       SET estado_cocina = ?1${columna ? `, ${columna} = COALESCE(${columna}, ?2)` : ""}
       WHERE id = ?3 AND estado != 'cancelado'`,
    ).bind(estado, ahora, params.id).run();
    if (result.meta.changes === 0) return json({ error: "La orden no existe o está cancelada." }, 404);
    return json({ ok: true, estado_cocina: estado });
  } catch (error) {
    console.error("No fue posible actualizar la comanda.", error);
    return json({ error: "No se pudo actualizar la comanda." }, 500);
  }
}
