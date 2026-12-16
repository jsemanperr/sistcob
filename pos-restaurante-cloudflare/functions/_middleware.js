import { ACTIVOS } from "./_shared/assets.gen.js";

// Cabeceras de seguridad del sitio (las mismas que public/_headers).
const SEGURIDAD = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
};

const ALIAS = {
  "/admin": "/admin.html",
  "/cocina": "/cocina.html",
  "/pantalla": "/pantalla.html",
  "/restaurante": "/restaurante.html",
  "/pollos": "/restaurante.html",
  "/caja": "/restaurante.html",
  "/herramientas": "/herramientas.html",
};
const binarios = new Map();

/** Los binarios (imágenes) se decodifican una sola vez por instancia. */
function cuerpoDe(ruta, activo) {
  if (activo.cuerpo !== undefined) return activo.cuerpo;
  if (!binarios.has(ruta)) binarios.set(ruta, Uint8Array.from(atob(activo.b64), (c) => c.charCodeAt(0)));
  return binarios.get(ruta);
}

// Sirve la caja y el panel empaquetados; la API sigue a sus propias Functions.
export async function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (url.protocol === "http:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
    url.protocol = "https:";
    return Response.redirect(url.href, 301);
  }
  if (url.pathname.startsWith("/api/") || !["GET", "HEAD"].includes(request.method)) return next();
  const ruta = ALIAS[url.pathname] || url.pathname;
  const activo = ACTIVOS[ruta];
  if (!activo) {
    return new Response("No encontrado", { status: 404, headers: { ...SEGURIDAD, "Content-Type": "text/plain; charset=utf-8" } });
  }
  const cabeceras = {
    ...SEGURIDAD,
    "Content-Type": activo.tipo,
    "Cache-Control": activo.b64 ? "public, max-age=604800" : "no-cache",
    ETag: activo.etag,
  };
  if (request.headers.get("If-None-Match") === activo.etag) return new Response(null, { status: 304, headers: cabeceras });
  return new Response(request.method === "HEAD" ? null : cuerpoDe(ruta, activo), { headers: cabeceras });
}
