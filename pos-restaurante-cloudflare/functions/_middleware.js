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

/* Registro de visitas: cada página vista se guarda en la base de J.O.S. (tabla visitas) para que José
   vea quién entra a su link. Solo datos que Cloudflare ya da en cada petición: lugar aproximado, red,
   navegador y de dónde llegó. No se usan cookies ni se rastrea nada dentro de la página. */
const BOT = /bot\b|bot\/|crawl|spider|slurp|curl|wget|python|go-http|java\/|httpclient|headless|lighthouse|scan|monitor|uptime|axios|node-fetch|okhttp|libwww|scrapy|censys|zgrab|masscan|nuclei|semrush|ahrefs|bytespider|gptbot|claudebot|perplexity/i;
const VISTA = /whatsapp|telegrambot|facebookexternalhit|facebot|twitterbot|slackbot|discordbot|linkedinbot|skypeuripreview|iframely|embedly|pinterest|redditbot|vkshare|snapchat.*preview|google-pagerenderer|applebot/i;
function dispositivo(ua) {
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) { const m = ua.match(/Android [\d.]+; ([^;)]+?)(?: Build|\))/); return m && !/^K$|wv/.test(m[1]) ? "Android · " + m[1].trim().slice(0, 30) : "Android"; }
  if (/Windows/.test(ua)) return "Windows";
  if (/Macintosh|Mac OS X/.test(ua)) return "Mac";
  if (/CrOS/.test(ua)) return "Chromebook";
  if (/Linux/.test(ua)) return "Linux";
  return ua ? "otro" : "sin navegador";
}
function navegador(ua) {
  const apps = [["Instagram", /Instagram/], ["Facebook", /FBAN|FBAV|FB_IAB/], ["TikTok", /musical_ly|BytedanceWebview|TikTok/], ["Snapchat", /Snapchat/], ["Telegram", /Telegram/], ["WhatsApp", /WhatsApp/], ["X (Twitter)", /Twitter/], ["LinkedIn", /LinkedInApp/], ["Discord", /Discord/]];
  for (const [n, re] of apps) if (re.test(ua)) return "dentro de " + n;
  if (/Edg\//.test(ua)) return "Edge"; if (/OPR\/|Opera/.test(ua)) return "Opera"; if (/SamsungBrowser/.test(ua)) return "Samsung Internet";
  if (/Firefox|FxiOS/.test(ua)) return "Firefox"; if (/CriOS|Chrome\//.test(ua)) return "Chrome"; if (/Safari\//.test(ua)) return "Safari";
  return "otro";
}
function procedencia(req, url, ua) {
  const nav = navegador(ua);
  if (nav.startsWith("dentro de ")) return nav.slice(10);
  if (url.searchParams.has("fbclid")) return "Facebook / Instagram";
  if (url.searchParams.has("gclid")) return "anuncio de Google";
  const ref = req.headers.get("referer") || "";
  if (!ref) return "directo (escribió el link o lo abrió de un chat)";
  try { const h = new URL(ref).hostname.replace(/^www\./, ""); return h === url.hostname.replace(/^www\./, "") ? "otra página del sitio" : h; } catch { return "desconocido"; }
}
async function registrarVisita(env, req, url, ruta) {
  if (!env.JOS) return;
  const cf = req.cf || {}, ua = (req.headers.get("user-agent") || "").slice(0, 400);
  const tipo = VISTA.test(ua) ? 2 : (!ua || BOT.test(ua) || !/^Mozilla\//.test(ua) || /JOS-|dashboard|prueba/i.test(ua)) ? 1 : 0;
  await env.JOS.prepare(
    "INSERT INTO visitas (ts, host, ruta, ip, pais, ciudad, region, lat, lon, org, asn, colo, ua, disp, nav, desde, idioma, tipo) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
  ).bind(
    new Date().toISOString(), url.hostname, ruta.slice(0, 120), req.headers.get("cf-connecting-ip") || "",
    cf.country || null, cf.city || null, cf.region || null, cf.latitude ? +cf.latitude : null, cf.longitude ? +cf.longitude : null,
    cf.asOrganization || null, cf.asn || null, cf.colo || null, ua, dispositivo(ua), navegador(ua), procedencia(req, url, ua).slice(0, 120),
    (req.headers.get("accept-language") || "").split(",")[0].slice(0, 20) || null, tipo
  ).run().catch(() => {});
}

// Sirve la caja y el panel empaquetados; la API sigue a sus propias Functions.
export async function onRequest({ request, next, env, waitUntil }) {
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
  if (request.method === "GET" && activo.tipo.startsWith("text/html") && !/prefetch|prerender/.test(request.headers.get("sec-purpose") || request.headers.get("purpose") || "")) {
    const p = registrarVisita(env, request, url, ruta);
    if (waitUntil) waitUntil(p);
  }
  if (request.headers.get("If-None-Match") === activo.etag) return new Response(null, { status: 304, headers: cabeceras });
  return new Response(request.method === "HEAD" ? null : cuerpoDe(ruta, activo), { headers: cabeceras });
}
