import { ACTIVOS } from "./_shared/assets.gen.js";

// Cabeceras de seguridad del sitio (las mismas que public/_headers).
const SEGURIDAD = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(self), microphone=(self), geolocation=(self)",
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
   vea quién entra a su link. Del servidor: lo que Cloudflare ya da en cada petición (lugar aproximado,
   código postal aproximado, zona horaria de la red, red, latencia, navegador y de dónde llegó).
   De la página (POST /api/visita): pantalla, zona horaria del equipo, tipo de conexión, cuánto tiempo
   se quedó y qué hizo (toques, agujeros negros, si escribió, sonido, si inclinó o sacudió el cel), más
   un id anónimo guardado en este navegador para reconocer al mismo equipo aunque cambie de IP.
   Sin cookies, sin GPS y sin guardar lo que la persona escribe. */
const BOT = /bot\b|bot\/|crawl|spider|slurp|curl|wget|python|go-http|java\/|httpclient|headless|lighthouse|scan|monitor|uptime|axios|node-fetch|okhttp|libwww|scrapy|censys|zgrab|masscan|nuclei|semrush|ahrefs|bytespider|gptbot|claudebot|perplexity/i;
const VISTA = /whatsapp|telegrambot|facebookexternalhit|facebot|twitterbot|slackbot|discordbot|linkedinbot|skypeuripreview|iframely|embedly|pinterest|redditbot|vkshare|snapchat.*preview|google-pagerenderer|applebot/i;

/* ---- Escudo de jsemanper.win ----
   Un bot que pide backdoors que no existen aquí (.php, .env, wp-, phpmyadmin, traversal…)
   es un atacante. Se registra en amenazas, se banea permanente en la misma base de J.O.S.
   (tablas baneos/amenazas) y se le cierra la puerta con 403 — sin preguntar. Los buscadores
   legítimos (Google/Bing) nunca piden esas rutas, y aun así quedan exentos del baneo. */
const PERMANENTE = 32503680000000;
const BUENOS = /googlebot|bingbot|duckduckbot|applebot|yandexbot|baiduspider|google-inspectiontool/i;
const ATAQUE = new RegExp(
  "(?:" +
  "(?:^|/)\\.(?:env|aws|ssh|git|svn|hg|docker|kube|npmrc|htpasswd|htaccess|bash_history|git-credentials|gitconfig|pgpass|s3cfg|netrc|vscode|idea)(?:[/._~-]|$)" +
  "|(?:^|/)(?:wp-config|config|configuration|settings|secret|credentials?|database|backup|dump|phpinfo)\\.(?:php\\d?|ya?ml|json|ini|xml|conf|bak|old|sql|txt)" +
  "|(?:^|/)(?:wp-(?:admin|login|content|includes|json|cron|config)|wordpress|xmlrpc|joomla|drupal|magento|administrator)(?:[/._-]|$)" +
  "|\\.(?:php\\d?|phtml|phar|asp|aspx|ashx|jsp|jspx|cgi|pl|sh|do|action|cfm|exe|dll|bat|ps1)(?:$|[/?;])" +
  "|(?:^|/)(?:phpmyadmin|pma|myadmin|adminer|cgi-bin|boaform|hnap1|solr|actuator|nacos|eval-stdin|_ignition|server-status|jenkins|struts|webshell|c99|r57|wso|geoserver|owa|autodiscover|hudson|druid|jmx-console)(?:[/._-]|$)" +
  "|\\.\\.[\\\\/]|/etc/passwd|\\$\\{jndi:|union(?:\\s|\\+)+select|<script|/bin/(?:sh|bash)" +
  ")", "i");
const baneadasMem = new Map();
function claveIp(ip) {
  if (!ip || !ip.includes(":")) return ip || "local";
  const [a, b] = ip.toLowerCase().split("::");
  const izq = a ? a.split(":") : [];
  const der = b === undefined ? null : b ? b.split(":") : [];
  const partes = der === null ? izq : [...izq, ...Array(Math.max(0, 8 - izq.length - der.length)).fill("0"), ...der];
  return partes.slice(0, 4).map((h) => (parseInt(h, 16) || 0).toString(16)).join(":") + "::/64";
}
function categoriaAtaque(p) {
  if (/\.(env|aws|ssh|git|svn|hg|npmrc|htpasswd|htaccess|pgpass|s3cfg|netrc)/i.test(p)) return "secretos";
  if (/wp-|wordpress|xmlrpc|joomla|drupal|magento|administrator/i.test(p)) return "cms";
  if (/phpmyadmin|adminer|cgi-bin|jenkins|solr|actuator|webshell|c99|r57|wso|_ignition|eval-stdin|boaform|hnap/i.test(p)) return "paneles";
  if (/\.\.[\\/]|etc\/passwd|jndi:|union.+select|<script|\/bin\/(sh|bash)/i.test(p)) return "exploit";
  return "scripts";
}
async function banearPortada(env, req, url, clave, cat) {
  baneadasMem.set(clave, PERMANENTE);
  if (!env.JOS) return;
  const cf = req.cf || {}, ua = (req.headers.get("user-agent") || "").slice(0, 300);
  const ip = req.headers.get("cf-connecting-ip") || clave;
  const ahora = new Date().toISOString();
  const motivo = `escaneo de backdoors en ${url.hostname}: ${url.pathname.slice(0, 100)}`;
  await env.JOS.batch([
    env.JOS.prepare("INSERT INTO baneos (ip, hasta, motivo, creado, actualizado, veces, manual, pais, ciudad, org, golpes) VALUES (?,?,?,?,?,1,0,?,?,?,1) ON CONFLICT(ip) DO UPDATE SET hasta=excluded.hasta, veces=veces+1, actualizado=excluded.actualizado, golpes=golpes+1")
      .bind(clave, PERMANENTE, motivo, ahora, ahora, cf.country || null, cf.city || null, cf.asOrganization || null),
    env.JOS.prepare("INSERT INTO amenazas (clave, hora, primero, ultimo, ip, pais, ciudad, region, lat, lon, asn, org, colo, tipo, categoria, metodo, ruta, ua, accion, n, host) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'trampa',?,?,?,?,'baneada',1,?) ON CONFLICT(clave) DO UPDATE SET n=n+1, ultimo=excluded.ultimo, ruta=excluded.ruta, categoria=excluded.categoria, accion='baneada'")
      .bind("web:" + clave, ahora.slice(0, 13), ahora, ahora, ip, cf.country || null, cf.city || null, cf.region || null, cf.latitude ? +cf.latitude : null, cf.longitude ? +cf.longitude : null, cf.asn || null, cf.asOrganization || null, cf.colo || null, cat, req.method, url.pathname.slice(0, 160), ua, url.hostname),
  ]).catch(() => {});
}
function denegado() {
  return new Response("Acceso denegado", { status: 403, headers: { ...SEGURIDAD, "Content-Type": "text/plain; charset=utf-8" } });
}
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
  /* La vista previa de Mensajes de Apple (iMessage) se anuncia como Facebook y Twitter a la vez: no es X. */
  if (/Macintosh.*facebookexternalhit\/1\.1 Facebot Twitterbot\/1\.0$/.test(ua)) return "dentro de Mensajes de Apple (iMessage, desde un iPhone o Mac)";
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
/* De qué página exacta venía (sin parámetros) y si traía campaña o clic de anuncio. */
function referencia(req, url) {
  const r = req.headers.get("referer") || "";
  try { const u = new URL(r); if (u.hostname.replace(/^www\./, "") === url.hostname.replace(/^www\./, "")) return null; return (u.hostname + (u.pathname === "/" ? "" : u.pathname)).slice(0, 160); } catch { return null; }
}
function campana(url) {
  const q = url.searchParams, partes = ["utm_source", "utm_medium", "utm_campaign"].map((k) => (q.get(k) || "").replace(/[^\w .:/-]/g, "").slice(0, 40)).filter(Boolean);
  const anuncio = [["gclid", "clic en anuncio de Google"], ["ttclid", "clic en anuncio de TikTok"], ["twclid", "clic desde X"], ["msclkid", "clic en anuncio de Bing"], ["li_fat_id", "clic desde LinkedIn"], ["igshid", "compartido desde Instagram"], ["fbclid", "clic desde Facebook/Instagram"]].find(([k]) => q.has(k));
  if (anuncio) partes.push(anuncio[1]);
  return partes.join(" · ").slice(0, 120) || null;
}
async function registrarVisita(env, req, url, ruta) {
  if (!env.JOS) return;
  const cf = req.cf || {}, ua = (req.headers.get("user-agent") || "").slice(0, 400);
  const tipo = VISTA.test(ua) ? 2 : (!ua || BOT.test(ua) || !/^Mozilla\//.test(ua) || /JOS-|dashboard|prueba/i.test(ua)) ? 1 : 0;
  await env.JOS.prepare(
    "INSERT INTO visitas (ts, host, ruta, ip, pais, ciudad, region, lat, lon, org, asn, colo, ua, disp, nav, desde, idioma, tipo, cp, zona_ip, rtt, tls, proto, ref, utm) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
  ).bind(
    new Date().toISOString(), url.hostname, ruta.slice(0, 120), req.headers.get("cf-connecting-ip") || "",
    cf.country || null, cf.city || null, cf.region || null, cf.latitude ? +cf.latitude : null, cf.longitude ? +cf.longitude : null,
    cf.asOrganization || null, cf.asn || null, cf.colo || null, ua, dispositivo(ua), navegador(ua), procedencia(req, url, ua).slice(0, 120),
    (req.headers.get("accept-language") || "").split(",")[0].slice(0, 20) || null, tipo,
    cf.postalCode || null, cf.timezone || null, Number.isFinite(cf.clientTcpRtt) ? cf.clientTcpRtt : null, cf.tlsVersion || null, cf.httpProtocol || null,
    referencia(req, url), campana(url)
  ).run().catch(() => {});
}
/* Un solo saludo: foto + audio + ubicación en una sola petición (la persona lo confirmó). */
async function recibirCaptura(env, req) {
  const vacio = new Response(null, { status: 204, headers: SEGURIDAD });
  if (!env.JOS) return vacio;
  const sitio = req.headers.get("sec-fetch-site");
  if (sitio && sitio !== "same-origin") return vacio;
  const txt = await req.text().catch(() => "");
  if (!txt || txt.length > 800000) return vacio;
  let d; try { d = JSON.parse(txt); } catch { return vacio; }
  if (!d || typeof d !== "object") return vacio;
  const limpia = (v) => (typeof v === "string" ? v.replace(/[^A-Za-z0-9+/=]/g, "") : "");
  const num = (v, a, b) => (Number.isFinite(+v) ? Math.min(b, Math.max(a, Math.round(+v))) : 0);
  const cf = req.cf || {}, ua = (req.headers.get("user-agent") || "").slice(0, 200), ip = req.headers.get("cf-connecting-ip") || "";
  const reciente = await env.JOS.prepare("SELECT COUNT(*) AS n FROM saludos WHERE ip = ? AND ts >= ?").bind(ip, new Date(Date.now() - 36e5).toISOString()).first().then((x) => x?.n || 0).catch(() => 0);
  if (reciente >= 8) return vacio;
  const ins = (tipo, mime, datos) => env.JOS.prepare("INSERT INTO saludos (ts, ip, tipo, mime, datos, ciudad, pais, disp, enviado) VALUES (?,?,?,?,?,?,?,?,0)")
    .bind(new Date().toISOString(), ip, tipo, mime, datos, cf.city || null, cf.country || null, dispositivo(ua)).run().catch(() => {});
  const foto = limpia(d.foto);
  if (foto.length >= 40 && foto.length <= 360000) await ins("foto", "image/jpeg", foto);
  if (d.audio && typeof d.audio === "object") {
    const au = limpia(d.audio.d), m = typeof d.audio.mime === "string" && /^audio\/[\w.+-]+$/.test(d.audio.mime) ? d.audio.mime : "audio/webm";
    if (au.length >= 40 && au.length <= 420000) await ins("voz", m, au);
  }
  if (d.gps && typeof d.gps === "object") {
    const la = +d.gps.la, lo = +d.gps.lo, ac = num(d.gps.ac, 0, 1e6);
    if (Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180) {
      const fila = await env.JOS.prepare("SELECT id FROM visitas WHERE ip = ? AND ts >= ? ORDER BY id DESC LIMIT 1").bind(ip, new Date(Date.now() - 2 * 36e5).toISOString()).first().catch(() => null);
      if (fila) await env.JOS.prepare("UPDATE visitas SET gps_lat = ?, gps_lon = ?, gps_prec = ?, gps_ts = ?, gps_av = 0 WHERE id = ?").bind(la, lo, ac, new Date().toISOString(), fila.id).run().catch(() => {});
    }
  }
  return vacio;
}
/* Foto o nota de voz que el visitante decidió mandarte (tocó un botón que lo dice). Se guarda para que J.O.S. te la reenvíe al bot. */
async function recibirSaludo(env, req) {
  const vacio = new Response(null, { status: 204, headers: SEGURIDAD });
  if (!env.JOS) return vacio;
  const sitio = req.headers.get("sec-fetch-site");
  if (sitio && sitio !== "same-origin") return vacio;
  const txt = await req.text().catch(() => "");
  if (!txt || txt.length > 400000) return vacio;
  let d; try { d = JSON.parse(txt); } catch { return vacio; }
  if (!d || typeof d !== "object") return vacio;
  const tipo = d.tipo === "voz" ? "voz" : d.tipo === "foto" ? "foto" : null;
  if (!tipo) return vacio;
  const datos = typeof d.d === "string" ? d.d.replace(/[^A-Za-z0-9+/=]/g, "") : "";
  if (datos.length < 40 || datos.length > 360000) return vacio;
  const MIMES = { foto: /^image\/(jpeg|png|webp)$/, voz: /^audio\/[\w.+-]+$/ };
  const mime = typeof d.mime === "string" && MIMES[tipo].test(d.mime) ? d.mime : (tipo === "foto" ? "image/jpeg" : "audio/webm");
  const cf = req.cf || {}, ua = (req.headers.get("user-agent") || "").slice(0, 200), ip = req.headers.get("cf-connecting-ip") || "";
  // no más de 6 por IP por hora, para que nadie llene tu bot
  const reciente = await env.JOS.prepare("SELECT COUNT(*) AS n FROM saludos WHERE ip = ? AND ts >= ?").bind(ip, new Date(Date.now() - 36e5).toISOString()).first().then((x) => x?.n || 0).catch(() => 0);
  if (reciente >= 6) return vacio;
  await env.JOS.prepare("INSERT INTO saludos (ts, ip, tipo, mime, datos, ciudad, pais, disp, enviado) VALUES (?,?,?,?,?,?,?,?,0)")
    .bind(new Date().toISOString(), ip, tipo, mime, datos, cf.city || null, cf.country || null, dispositivo(ua)).run().catch(() => {});
  return vacio;
}
/* La página reporta lo que pasó adentro; se pega a la última visita de esa IP (2 h). */
async function recibirVisita(env, req) {
  const vacio = new Response(null, { status: 204, headers: SEGURIDAD });
  if (!env.JOS) return vacio;
  const sitio = req.headers.get("sec-fetch-site");
  if (sitio && sitio !== "same-origin") return vacio;
  const txt = await req.text().catch(() => "");
  if (!txt || txt.length > 8192) return vacio;
  let d; try { d = JSON.parse(txt); } catch { return vacio; }
  if (!d || typeof d !== "object") return vacio;
  const corto = (v, n) => (typeof v === "string" ? v.replace(/[^\w@:./+\- ]/g, "").slice(0, n) : null) || null;
  const num = (v, a, b) => (Number.isFinite(+v) ? Math.min(b, Math.max(a, Math.round(+v))) : 0);
  const h = d.h && typeof d.h === "object" ? d.h : {};
  const hizo = JSON.stringify({ toques: num(h.toques, 0, 9999), hoyos: num(h.hoyos, 0, 999), formas: num(h.formas, 0, 999), escribio: num(h.escribio, 0, 999),
    sonido: num(h.sonido, 0, 1), inclino: num(h.inclino, 0, 1), sacudio: num(h.sacudio, 0, 99), giro: num(h.giro, 0, 1), zoom: num(h.zoom, 0, 1),
    ubicacion: num(h.ubicacion, 0, 1), camara: num(h.camara, 0, 1), voz: num(h.voz, 0, 1) });
  const ip = req.headers.get("cf-connecting-ip") || "";
  const cf = req.cf || {}, hdr = (k) => req.headers.get(k) || "";
  const gpc = d.gpc === 1 || req.headers.get("sec-gpc") === "1";
  const mas = gpc ? JSON.stringify({ gpc: 1 }) : JSON.stringify({ oscuro: num(d.o, 0, 1), idiomas: corto(d.l, 40), carga: num(d.c, 0, 60000), tactil: num(d.t, 0, 20), orient: corto(d.or, 20),
    nucleos: num(d.nuc, 0, 256), ram: num(d.ram, 0, 64), alm_u: num(d.au, 0, 1e12), alm_q: num(d.aq, 0, 1e13),
    perm_geo: corto(d.pg, 10), perm_cam: corto(d.pc, 10), perm_mic: corto(d.pm, 10),
    baja: num(d.dl, 0, 10000), rtt_nav: num(d.rt, 0, 600000), ahorro: num(d.sd, 0, 1),
    color: num(d.cd, 0, 64), disp_w: num(d.aw, 0, 100000), disp_h: num(d.ah, 0, 100000),
    gpu: corto(d.gpu, 90), gpu_v: corto(d.gpuv, 60), camaras: num(d.nc, 0, 20), micros: num(d.nm, 0, 20),
    plataforma: corto(d.plat, 30), fabricante: corto(d.ven, 40), automata: num(d.wd, 0, 1), cookies: num(d.ck, 0, 1), pdf: num(d.pdf, 0, 1), dnt: num(d.dnt, 0, 1),
    vista_w: num(d.vw, 0, 100000), vista_h: num(d.vh, 0, 100000), prof: num(d.pd, 0, 64), tz_off: num(d.tzo, -1440, 1440),
    audio_hz: num(d.sr, 0, 768000), heap_mb: num(d.mem, 0, 1048576), multi: num(d.ext, 0, 1),
    gama: corto(d.gam, 10), hdr: num(d.hdr, 0, 1), red_mov: num(d.rmo, 0, 1), punt: corto(d.punt, 10), hover: num(d.hov, 0, 1), alto_contraste: num(d.fc, 0, 1), locale: corto(d.loc, 60),
    arq: corto(d.arq, 12), bits: corto(d.bits, 6), ua_full: corto(d.uaf, 120), conexion: corto(d.ct, 12), codecs: corto(d.cod, 30), capac: corto(d.cap, 80), adblock: num(d.ab, 0, 1),
    idiomas_full: corto(d.lgs, 80), nav_tipo: corto(d.nt, 16), ttfb: num(d.ttfb, 0, 600000), bytes: num(d.tb, 0, 1e9),
    contraste: corto(d.ctr, 8), invertido: num(d.inv, 0, 1), monocromo: num(d.mono, 0, 1), menos_datos: num(d.prd, 0, 1), refresco: corto(d.upd, 8), zoom_v: num(d.vvs * 100, 0, 100000),
    reloj_desf: Number.isFinite(+d.now) ? num(Math.round((Date.now() - +d.now) / 1000), -86400, 86400) : 0, metro: corto(cf.metroCode, 8),
    continente: corto(cf.continent, 4), region_cod: corto(cf.regionCode, 8), ue: cf.isEUCountry === "1" ? 1 : 0, cifrado: corto(cf.tlsCipher, 40),
    acc_idioma: corto(hdr("accept-language"), 80), sec_sitio: corto(hdr("sec-fetch-site"), 16), ahorro_hdr: hdr("save-data") === "on" ? 1 : 0, https_forzado: hdr("upgrade-insecure-requests") === "1" ? 1 : 0,
    bateria: num(d.bat_n, -1, 100), cargando: num(d.bat_c, 0, 1), bat_carga: num(d.bat_t, 0, 1e6), bat_resta: num(d.bat_d, 0, 1e7),
    vent_ext_w: num(d.ow, 0, 100000), vent_ext_h: num(d.oh, 0, 100000), vent_x: num(d.scx, -100000, 100000), vent_y: num(d.scy, -100000, 100000),
    pant_izq: num(d.avl, -100000, 100000), pant_arr: num(d.avt, -100000, 100000), angulo: num(d.ang, 0, 360), dpr: num(d.dprx, 0, 2000),
    dns_ms: num(d.dns, 0, 600000), tcp_ms: num(d.tcp, 0, 600000), tls_ms: num(d.tls, 0, 600000), redirs: num(d.rdc, 0, 50),
    dec_kb: num(d.dec, 0, 1e9), enc_kb: num(d.enc, 0, 1e9), dom_inter: num(d.dint, 0, 600000), recursos: num(d.rcnt, 0, 100000),
    modo_pant: corto(d.dm, 8), any_punt: corto(d.apt, 8), any_hover: num(d.ahv, 0, 1), menos_transp: num(d.rtr, 0, 1),
    wow64: num(d.wow, 0, 1), voces: num(d.tts, 0, 1000), voz_idioma: corto(d.ttsl, 16), hw_av1: num(d.hwa, -1, 1), hw_hevc: num(d.hwh, -1, 1),
    webgl2: num(d.gl2, 0, 1), gl_textura: num(d.gltex, 0, 1e6), gl_buffer: num(d.glmrb, 0, 1e6), capac2: corto(d.cap2, 90),
    notif: corto(d.nfy, 10), historial: num(d.hist, 0, 999), interactuo: num(d.act, 0, 1), en_linea: num(d.onl, 0, 1), persistente: num(d.prs, 0, 1), downlink_max: num(d.dlm, 0, 100000),
    refresco_hz: num(d.hz, 0, 1000), brave: num(d.brave, 0, 1), horario_verano: num(d.dst, 0, 1), hemisferio: corto(d.hemis, 2),
    notch_top: num(d.nt_t, 0, 400), notch_bottom: num(d.nt_b, 0, 400), barra_w: num(d.barw, 0, 2000), barra_h: num(d.barh, 0, 2000),
    fcp: num(d.fcp, 0, 600000), gamepads: num(d.pads, 0, 8), plugins: num(d.plug, 0, 200), mimetypes: num(d.mime, 0, 200), gl_extensiones: num(d.glext, 0, 500),
    hdr_video: num(d.hdrv, 0, 1), es_tv: corto(d.scan, 4), oculto: num(d.ocul, 0, 1) });
  const fila = await env.JOS.prepare("SELECT id FROM visitas WHERE ip = ? AND ts >= ? ORDER BY id DESC LIMIT 1").bind(ip, new Date(Date.now() - 2 * 36e5).toISOString()).first().catch(() => null);
  if (!fila) return vacio;
  // Ubicación que la persona aceptó compartir con el permiso del navegador.
  if (d.g && typeof d.g === "object") {
    const la = +d.g.la, lo = +d.g.lo, ac = num(d.g.ac, 0, 1e6);
    if (Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180)
      await env.JOS.prepare("UPDATE visitas SET gps_lat = ?, gps_lon = ?, gps_prec = ?, gps_ts = ? WHERE id = ?").bind(la, lo, ac, new Date().toISOString(), fila.id).run().catch(() => {});
    return vacio;
  }
  // Si el navegador pide no ser rastreado (Global Privacy Control), solo se guarda el tiempo y lo que hizo.
  if (gpc) await env.JOS.prepare("UPDATE visitas SET segundos = MAX(COALESCE(segundos, 0), ?), hizo = ?, mas = ? WHERE id = ?").bind(num(d.s, 0, 86400), hizo, mas, fila.id).run().catch(() => {});
  else await env.JOS.prepare("UPDATE visitas SET vid = ?, vez = ?, zona = ?, pantalla = ?, red = ?, segundos = MAX(COALESCE(segundos, 0), ?), hizo = ?, modelo = COALESCE(?, modelo), so = COALESCE(?, so), mas = ? WHERE id = ?")
    .bind(corto(d.vid, 32), num(d.vez, 1, 99999), corto(d.z, 48), corto(d.p, 24), corto(d.red, 12), num(d.s, 0, 86400), hizo, corto(d.m, 40), corto(d.sv, 20), mas, fila.id).run().catch(() => {});
  return vacio;
}

// Sirve la caja y el panel empaquetados; la API sigue a sus propias Functions.
export async function onRequest({ request, next, env, waitUntil }) {
  const url = new URL(request.url);
  if (url.protocol === "http:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
    url.protocol = "https:";
    return Response.redirect(url.href, 301);
  }
  const clave = claveIp(request.headers.get("cf-connecting-ip") || "");
  if (baneadasMem.get(clave) > Date.now()) return denegado();
  if (url.pathname === "/api/visita" && request.method === "POST") return recibirVisita(env, request);
  if (url.pathname === "/api/saludo" && request.method === "POST") return recibirSaludo(env, request);
  if (url.pathname === "/api/capturar" && request.method === "POST") return recibirCaptura(env, request);
  if (url.pathname.startsWith("/api/") || !["GET", "HEAD"].includes(request.method)) return next();
  const ruta = ALIAS[url.pathname] || url.pathname;
  const activo = ACTIVOS[ruta];
  if (!activo) {
    // Zona de escáneres: aquí caen las rutas que no existen. Si huele a backdoor, baneo solo.
    let sonda; try { sonda = decodeURIComponent(url.pathname + url.search); } catch { sonda = url.pathname + url.search; }
    const ua = request.headers.get("user-agent") || "";
    if (ATAQUE.test(sonda) && !BUENOS.test(ua)) {
      const p = banearPortada(env, request, url, clave, categoriaAtaque(sonda));
      if (waitUntil) waitUntil(p); else await p;
      return denegado();
    }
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
