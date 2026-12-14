import { ACTIVOS } from "./_shared/assets.gen.js";

// Cabeceras de seguridad del sitio (las mismas que public/_headers).
const SEGURIDAD = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
};

// Sirve la caja y el panel empaquetados; la API sigue a sus propias Functions.
export async function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/") || !["GET", "HEAD"].includes(request.method)) return next();
  const ruta = url.pathname === "/admin" ? "/admin.html" : url.pathname;
  const activo = ACTIVOS[ruta];
  if (!activo) {
    return new Response("No encontrado", { status: 404, headers: { ...SEGURIDAD, "Content-Type": "text/plain; charset=utf-8" } });
  }
  const cabeceras = { ...SEGURIDAD, "Content-Type": activo.tipo, "Cache-Control": "no-cache", ETag: activo.etag };
  if (request.headers.get("If-None-Match") === activo.etag) return new Response(null, { status: 304, headers: cabeceras });
  return new Response(request.method === "HEAD" ? null : activo.cuerpo, { headers: cabeceras });
}
