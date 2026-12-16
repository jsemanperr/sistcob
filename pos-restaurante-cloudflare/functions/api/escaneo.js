// Checador público "¿Qué tan segura es tu página?" de la portada.
// Solo hace lo que haría un navegador: pide la página principal (y
// /.well-known/security.txt), lee las cabeceras y consulta DNS públicos.
// No busca archivos expuestos ni prueba vulnerabilidades.
import { json } from "../_shared/http.js";

const DOMINIO = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/u;
const RESERVADOS = /(?:^|\.)(?:localhost|local|localdomain|internal|intranet|lan|home|corp|test|invalid|example|onion|arpa)$/u;
const AGENTE = "Mozilla/5.0 (compatible; ChecadorJsemanper/1.0; +https://jsemanper.win)";
const ESPERA_MS = 8000;
const MAX_SALTOS = 5;
const CACHE_MIN = 10;
const POR_IP = 8; // revisiones nuevas por IP cada 10 minutos
const GLOBAL_HORA = 600;

export const CALIFICACIONES = ["A+", "A", "B", "C", "D", "F"];

let tablaLista = false;
async function preparar(db) {
  if (tablaLista) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS escaneos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dominio TEXT NOT NULL,
      ip TEXT NOT NULL DEFAULT '',
      calificacion TEXT NOT NULL,
      puntos INTEGER NOT NULL,
      resultado TEXT NOT NULL,
      fecha TEXT NOT NULL DEFAULT (datetime('now'))
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_escaneos_ip ON escaneos(ip, fecha)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_escaneos_dominio ON escaneos(dominio, fecha)"),
  ]);
  tablaLista = true;
}

/** Convierte lo que escribió la persona ("https://Tienda.mx/x") en "tienda.mx". */
export function normalizarDominio(texto) {
  const crudo = String(texto ?? "").trim().toLowerCase();
  if (!crudo || crudo.length > 300) return null;
  let host;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//u.test(crudo) ? crudo : `https://${crudo}`).hostname;
  } catch {
    return null;
  }
  host = host.replace(/\.$/u, "");
  if (!DOMINIO.test(host) || RESERVADOS.test(host)) return null;
  return host;
}

export function letra(puntos) {
  if (puntos >= 95) return "A+";
  if (puntos >= 90) return "A";
  if (puntos >= 80) return "B";
  if (puntos >= 70) return "C";
  if (puntos >= 60) return "D";
  return "F";
}

async function huella(texto) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`checador:${texto}`));
  return [...new Uint8Array(bytes)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function pedir(url) {
  const r = await fetch(url, {
    method: "GET",
    redirect: "manual",
    headers: { "User-Agent": AGENTE, Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
    signal: AbortSignal.timeout(ESPERA_MS),
  });
  r.body?.cancel().catch(() => {});
  return r;
}

/** Sigue redirecciones a mano, solo hacia dominios públicos válidos. */
async function seguir(url) {
  let actual = url;
  let ultima = null;
  for (let i = 0; i <= MAX_SALTOS; i += 1) {
    let r;
    try {
      r = await pedir(actual);
    } catch (error) {
      // Si falla un salto intermedio, nos quedamos con lo último que sí contestó.
      if (ultima) return ultima;
      throw error;
    }
    ultima = { respuesta: r, url: actual };
    const destino = r.headers.get("location");
    if (r.status < 300 || r.status >= 400 || !destino) return ultima;
    const siguiente = new URL(destino, actual);
    if (!["http:", "https:"].includes(siguiente.protocol) || !normalizarDominio(siguiente.hostname)) return ultima;
    actual = siguiente.href;
  }
  return ultima;
}

async function dns(nombre, tipo) {
  try {
    const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(nombre)}&type=${tipo}&do=1`, {
      headers: { Accept: "application/dns-json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

const textos = (respuesta, tipo) =>
  (respuesta?.Answer || []).filter((a) => a.type === tipo).map((a) => String(a.data).replace(/"\s+"/gu, "").replace(/"/gu, ""));

function revision(id, titulo, estado, detalle, consejo, castigo) {
  return { id, titulo, estado, detalle, consejo: estado === "ok" ? "" : consejo, castigo: estado === "ok" ? 0 : castigo };
}

/** Califica cabeceras ya leídas. Separado para poder probarlo sin red. */
export function revisarCabeceras(h, { https, redirigeHttps }) {
  const r = [];
  const csp = h.get("content-security-policy") || "";
  const hsts = h.get("strict-transport-security") || "";
  const edad = Number(/max-age=(\d+)/iu.exec(hsts)?.[1] || 0);

  r.push(https
    ? revision("https", "Conexión segura (HTTPS)", "ok", "Tu página carga con candado.", "", 0)
    : revision("https", "Conexión segura (HTTPS)", "mal", "No abre por HTTPS o el certificado falla.",
      "Activa un certificado gratis (Cloudflare o Let's Encrypt) y sirve todo por https://.", 35));
  r.push(redirigeHttps
    ? revision("redir", "Manda de http a https", "ok", "Quien entra por http:// termina en https://.", "", 0)
    : revision("redir", "Manda de http a https", "mal", "Por http:// la página no te pasa a la versión segura.",
      "Redirige todo el tráfico http:// a https:// (en Cloudflare: Always Use HTTPS).", 10));
  if (!hsts) {
    r.push(revision("hsts", "HSTS", "mal", "El navegador no sabe que siempre debe usar HTTPS.",
      "Agrega Strict-Transport-Security: max-age=31536000; includeSubDomains.", 10));
  } else if (edad < 15552000) {
    r.push(revision("hsts", "HSTS", "aviso", `Está, pero dura poco (${Math.round(edad / 86400)} días).`,
      "Súbelo a por lo menos 6 meses: max-age=15552000 o más.", 4));
  } else {
    r.push(revision("hsts", "HSTS", "ok", `Activo por ${Math.round(edad / 86400)} días.`, "", 0));
  }
  r.push(csp
    ? revision("csp", "Política de contenido (CSP)", /unsafe-inline/iu.test(csp) && /script-src[^;]*unsafe-inline/iu.test(csp) ? "aviso" : "ok",
      /script-src[^;]*unsafe-inline/iu.test(csp) ? "Tiene CSP, pero deja correr scripts en línea." : "Limita de dónde se cargan scripts y estilos.",
      "Quita 'unsafe-inline' de script-src y mueve tus scripts a archivos.", 4)
    : revision("csp", "Política de contenido (CSP)", "mal", "Sin CSP, un script inyectado corre sin freno.",
      "Agrega Content-Security-Policy, por ejemplo: default-src 'self'.", 10));
  const marco = /frame-ancestors/iu.test(csp) || /^(deny|sameorigin)$/iu.test((h.get("x-frame-options") || "").trim());
  r.push(marco
    ? revision("marco", "Protección contra clickjacking", "ok", "Nadie puede meter tu página en un iframe.", "", 0)
    : revision("marco", "Protección contra clickjacking", "mal", "Otra página podría mostrar la tuya escondida y engañar clics.",
      "Agrega X-Frame-Options: DENY o frame-ancestors 'none' en la CSP.", 6));
  r.push(/nosniff/iu.test(h.get("x-content-type-options") || "")
    ? revision("nosniff", "X-Content-Type-Options", "ok", "El navegador no adivina tipos de archivo.", "", 0)
    : revision("nosniff", "X-Content-Type-Options", "mal", "El navegador puede interpretar archivos como lo que no son.",
      "Agrega X-Content-Type-Options: nosniff.", 5));
  r.push(h.get("referrer-policy")
    ? revision("referrer", "Referrer-Policy", "ok", "Controla qué se filtra al dar clic a otros sitios.", "", 0)
    : revision("referrer", "Referrer-Policy", "mal", "Tus URLs completas se pueden filtrar a otros sitios.",
      "Agrega Referrer-Policy: strict-origin-when-cross-origin.", 3));
  r.push(h.get("permissions-policy")
    ? revision("permisos", "Permissions-Policy", "ok", "Limita cámara, micrófono y ubicación.", "", 0)
    : revision("permisos", "Permissions-Policy", "aviso", "No dice qué permisos del navegador puede usar.",
      "Agrega Permissions-Policy: camera=(), microphone=(), geolocation=().", 2));
  const servidor = h.get("server") || "";
  const motor = h.get("x-powered-by") || "";
  r.push(motor || /\d/u.test(servidor)
    ? revision("huella", "Oculta su tecnología", "aviso", `Presume ${[servidor, motor].filter(Boolean).join(" · ")}.`,
      "Quita X-Powered-By y la versión del Server: así un atacante sabe menos.", 4)
    : revision("huella", "Oculta su tecnología", "ok", "No anuncia versiones del servidor.", "", 0));
  const galletas = typeof h.getSetCookie === "function" ? h.getSetCookie() : (h.get("set-cookie") ? [h.get("set-cookie")] : []);
  if (galletas.length) {
    const flojas = galletas.filter((c) => !/;\s*secure/iu.test(c) || !/;\s*samesite/iu.test(c));
    r.push(flojas.length
      ? revision("cookies", "Cookies protegidas", "mal", `${flojas.length} de ${galletas.length} cookies sin Secure o SameSite.`,
        "Marca tus cookies con Secure y SameSite=Lax (y HttpOnly las de sesión).", 5)
      : revision("cookies", "Cookies protegidas", "ok", "Las cookies van con Secure y SameSite.", "", 0));
  }
  return r;
}

export function revisarDns({ spf, dmarc, caa, dnssec }) {
  const r = [];
  r.push(spf.length
    ? revision("spf", "SPF (correo)", "ok", "Dice qué servidores pueden mandar correo por ti.", "", 0)
    : revision("spf", "SPF (correo)", "mal", "Cualquiera puede mandar correos haciéndose pasar por tu dominio.",
      "Agrega un TXT como: v=spf1 include:_spf.tuproveedor.com -all (o v=spf1 -all si no mandas correo).", 6));
  const politica = /;\s*p=(\w+)/iu.exec(dmarc[0] || "")?.[1]?.toLowerCase();
  if (!dmarc.length) {
    r.push(revision("dmarc", "DMARC (correo)", "mal", "Nadie rechaza los correos falsos con tu nombre.",
      "Agrega en _dmarc un TXT: v=DMARC1; p=reject (o empieza con p=quarantine).", 7));
  } else if (politica === "none") {
    r.push(revision("dmarc", "DMARC (correo)", "aviso", "Está en p=none: solo observa, no bloquea.",
      "Cuando revises los reportes, súbelo a p=quarantine o p=reject.", 2));
  } else {
    r.push(revision("dmarc", "DMARC (correo)", "ok", `Política p=${politica || "?"}.`, "", 0));
  }
  r.push(dnssec
    ? revision("dnssec", "DNSSEC", "ok", "Las respuestas DNS van firmadas.", "", 0)
    : revision("dnssec", "DNSSEC", "aviso", "Tus DNS no van firmados.", "Actívalo en tu proveedor de DNS (en Cloudflare es un clic).", 3));
  r.push(caa.length
    ? revision("caa", "CAA", "ok", "Solo ciertas autoridades pueden darte certificados.", "", 0)
    : revision("caa", "CAA", "aviso", "Cualquier autoridad puede emitir un certificado para ti.",
      "Agrega registros CAA (por ejemplo 0 issue \"letsencrypt.org\").", 2));
  return r;
}

async function analizar(dominio, { propio = false } = {}) {
  let https = false;
  let redirigeHttps = false;
  let cabeceras = new Headers();
  let final = `https://${dominio}/`;
  let estado = 0;

  const [principal, plano, spfR, dmarcR, caaR, aR, sec] = await Promise.all([
    seguir(`https://${dominio}/`).catch(() => null),
    seguir(`http://${dominio}/`).catch(() => null),
    dns(dominio, "TXT"),
    dns(`_dmarc.${dominio}`, "TXT"),
    dns(dominio, "CAA"),
    dns(dominio, "A"),
    pedir(`https://${dominio}/.well-known/security.txt`).catch(() => null),
  ]);

  if (principal && ![525, 526].includes(principal.respuesta.status)) {
    https = new URL(principal.url).protocol === "https:";
    cabeceras = principal.respuesta.headers;
    final = principal.url;
    estado = principal.respuesta.status;
  }
  if (plano) {
    // Sigue toda la cadena: hay sitios que primero mandan a http://www. y luego a https.
    const destino = plano.respuesta.headers.get("location") || "";
    const ultimo = plano.respuesta.status >= 300 && plano.respuesta.status < 400 && destino
      ? new URL(destino, plano.url).href
      : plano.url;
    redirigeHttps = /^https:\/\//iu.test(ultimo);
  } else if (https) {
    redirigeHttps = true; // El puerto 80 ni contesta: no hay versión insegura.
  }
  // Pedirse a sí mismo por http no pasa por la orilla de Cloudflare; el middleware
  // de este sitio ya manda todo http a https (verificado desde fuera).
  if (propio && https) redirigeHttps = true;

  if (!principal && !plano) {
    return (aR?.Answer || []).length ? { sinRespuesta: true } : null;
  }
  // Páginas de "no eres humano", límites o errores: no se califica lo que no es su página.
  if (estado === 429 || estado === 403 || estado >= 500) return { bloqueado: estado };

  const revisiones = [
    ...revisarCabeceras(cabeceras, { https, redirigeHttps }),
    ...revisarDns({
      spf: textos(spfR, 16).filter((t) => /^v=spf1/iu.test(t)),
      dmarc: textos(dmarcR, 16).filter((t) => /^v=dmarc1/iu.test(t)),
      caa: (caaR?.Answer || []).filter((a) => a.type === 257),
      dnssec: Boolean(aR?.AD),
    }),
  ];
  const conSecurityTxt = Boolean(sec && sec.status === 200 && /text\/plain/iu.test(sec.headers.get("content-type") || ""));
  revisiones.push(conSecurityTxt
    ? revision("securitytxt", "security.txt", "ok", "Hay a quién avisarle si alguien encuentra una falla.", "", 0)
    : revision("securitytxt", "security.txt", "aviso", "No hay contacto para reportar fallas.",
      "Publica /.well-known/security.txt con un Contact: y una fecha Expires:.", 1));

  const puntos = Math.max(0, 100 - revisiones.reduce((s, r) => s + r.castigo, 0));
  return {
    v: 2,
    dominio,
    url: final,
    estado,
    puntos,
    calificacion: letra(puntos),
    revisiones: revisiones.map(({ castigo, ...resto }) => resto),
  };
}

async function estadisticas(db) {
  const { results } = await db.prepare(
    "SELECT calificacion, COUNT(*) AS n FROM escaneos WHERE resultado LIKE '%\"v\":2%' GROUP BY calificacion",
  ).all();
  const distribucion = Object.fromEntries(CALIFICACIONES.map((c) => [c, 0]));
  let total = 0;
  for (const fila of results) {
    distribucion[fila.calificacion] = fila.n;
    total += fila.n;
  }
  return { total, distribucion };
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  try {
    await preparar(env.DB);
    if (url.searchParams.has("stats")) {
      return json(await estadisticas(env.DB), 200, { "Cache-Control": "public, max-age=60" });
    }

    const dominio = normalizarDominio(url.searchParams.get("sitio"));
    if (!dominio) return json({ error: "Escribe un dominio válido, por ejemplo: mitienda.com" }, 400);

    const guardado = await env.DB.prepare(
      `SELECT resultado, fecha FROM escaneos
       WHERE dominio = ? AND fecha >= datetime('now', ?) AND resultado LIKE '%"v":2%'
       ORDER BY id DESC LIMIT 1`,
    ).bind(dominio, `-${CACHE_MIN} minutes`).first();
    if (guardado) {
      return json({ ...JSON.parse(guardado.resultado), revisado: `${guardado.fecha}Z`, guardado: true });
    }

    const ip = await huella(request.headers.get("CF-Connecting-IP") || "desconocida");
    const cupo = await env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM escaneos WHERE ip = ? AND fecha >= datetime('now', '-10 minutes')) AS mias,
         (SELECT COUNT(*) FROM escaneos WHERE fecha >= datetime('now', '-1 hour')) AS todas`,
    ).bind(ip).first();
    if (cupo.mias >= POR_IP || cupo.todas >= GLOBAL_HORA) {
      return json({ error: "Muchas revisiones seguidas. Espera unos minutos y vuelve a intentar." }, 429, { "Retry-After": "300" });
    }

    const resultado = await analizar(dominio, { propio: dominio === url.hostname });
    if (!resultado) return json({ error: `No encontré ${dominio}. ¿Lo escribiste bien?` }, 404);
    if (resultado.sinRespuesta) return json({ error: `${dominio} existe pero no contestó. ¿Está en línea?` }, 422);
    if (resultado.bloqueado) {
      return json({ error: `${dominio} no se dejó revisar ahorita (respondió ${resultado.bloqueado}). Intenta en un rato.` }, 422);
    }

    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO escaneos (dominio, ip, calificacion, puntos, resultado) VALUES (?, ?, ?, ?, ?)",
      ).bind(dominio, ip, resultado.calificacion, resultado.puntos, JSON.stringify(resultado)),
      // La huella de la IP solo sirve para el límite: se borra al día.
      env.DB.prepare("UPDATE escaneos SET ip = '' WHERE ip != '' AND fecha < datetime('now', '-1 day')"),
    ]);
    return json({ ...resultado, revisado: new Date().toISOString(), guardado: false });
  } catch (error) {
    console.error("Falló el checador.", error);
    return json({ error: "No se pudo revisar ahorita. Intenta otra vez en un momento." }, 500);
  }
}
