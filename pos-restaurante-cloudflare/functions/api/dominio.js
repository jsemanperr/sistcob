// Datos públicos de un dominio para el detector de links estafa:
// si existe en DNS y cuándo se registró (RDAP del registro oficial). Nunca visita el link.
import { json } from "../_shared/http.js";
import { normalizarDominio } from "./escaneo.js";

// Sufijos de dos niveles comunes (lo suficiente para MX y LatAm).
const DOBLES = new Set([
  "com.mx", "org.mx", "gob.mx", "edu.mx", "net.mx", "mx.com",
  "com.ar", "com.br", "com.co", "com.pe", "com.ve", "com.ec", "com.uy", "com.gt", "com.do",
  "co.uk", "org.uk", "co.jp", "com.au", "co.nz", "co.za", "com.es",
]);

export function registrable(host) {
  const partes = host.split(".");
  if (partes.length <= 2) return host;
  const ultimos2 = partes.slice(-2).join(".");
  return DOBLES.has(ultimos2) ? partes.slice(-3).join(".") : ultimos2;
}

async function existe(dominio) {
  try {
    const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(dominio)}&type=A`, {
      headers: { Accept: "application/dns-json" },
      signal: AbortSignal.timeout(5000),
    });
    const d = await r.json();
    if (d.Status === 3) return false; // NXDOMAIN
    return (d.Answer || []).length > 0 ? true : null;
  } catch {
    return null;
  }
}

// Servidor RDAP oficial de cada terminación, según la lista de IANA.
async function servidorRdap(tld) {
  try {
    const r = await fetch("https://data.iana.org/rdap/dns.json", {
      cf: { cacheTtl: 86400, cacheEverything: true },
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return null;
    const { services = [] } = await r.json();
    const servicio = services.find(([tlds]) => tlds.includes(tld));
    const base = servicio?.[1]?.find((u) => u.startsWith("https://")) || servicio?.[1]?.[0];
    return base ? (base.endsWith("/") ? base : `${base}/`) : null;
  } catch {
    return null;
  }
}

async function registrado(dominio) {
  const tld = dominio.split(".").pop();
  const base = (await servidorRdap(tld)) || "https://rdap.org/";
  try {
    const r = await fetch(`${base}domain/${encodeURIComponent(dominio)}`, {
      headers: { Accept: "application/rdap+json, application/json" },
      redirect: "follow",
      cf: { cacheTtl: 86400, cacheEverything: true },
      signal: AbortSignal.timeout(7000),
    });
    if (!r.ok) return null;
    const d = await r.json();
    const evento = (d.events || []).find((e) => e.eventAction === "registration");
    const fecha = evento ? new Date(evento.eventDate) : null;
    return fecha && !Number.isNaN(fecha.getTime()) ? fecha.toISOString() : null;
  } catch {
    return null;
  }
}

export async function onRequestGet({ request }) {
  const host = normalizarDominio(new URL(request.url).searchParams.get("d"));
  if (!host) return json({ error: "Dominio inválido." }, 400);
  const base = registrable(host);
  const [hayDns, creado] = await Promise.all([existe(host), registrado(base)]);
  const dias = creado ? Math.floor((Date.now() - Date.parse(creado)) / 86_400_000) : null;
  return json({ host, dominio: base, existe: hayDns, creado, dias }, 200, { "Cache-Control": "public, max-age=3600" });
}
