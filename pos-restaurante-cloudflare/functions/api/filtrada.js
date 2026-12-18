// "¿Ya se filtró tu contraseña?" con k-anonimato (Have I Been Pwned):
// el navegador calcula SHA-1 de la contraseña y solo manda aquí los primeros
// 5 caracteres de esa huella. Ni la contraseña ni la huella completa salen
// del celular; aquí solo se pide la lista de huellas que empiezan igual.
import { json } from "../_shared/http.js";

export async function onRequestGet({ request }) {
  const prefijo = (new URL(request.url).searchParams.get("p") || "").toUpperCase();
  if (!/^[0-9A-F]{5}$/u.test(prefijo)) return json({ error: "Prefijo inválido." }, 400);
  try {
    const r = await fetch(`https://api.pwnedpasswords.com/range/${prefijo}`, {
      headers: { "Add-Padding": "true", "User-Agent": "jsemanper.win-checador" },
      cf: { cacheTtl: 86400, cacheEverything: true },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return json({ error: "El servicio de filtraciones no respondió." }, 424);
    return new Response(await r.text(), {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return json({ error: "El servicio de filtraciones no respondió." }, 424);
  }
}
