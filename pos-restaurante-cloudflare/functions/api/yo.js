// "Lo que una página sabe de ti": devuelve a cada quien SUS propios datos de
// conexión tal como los ve Cloudflare. No se guarda nada.
import { json } from "../_shared/http.js";

export async function onRequestGet({ request }) {
  const cf = request.cf || {};
  const texto = (v) => (typeof v === "string" && v ? v.slice(0, 120) : null);
  return json({
    ip: request.headers.get("CF-Connecting-IP") || null,
    pais: texto(cf.country),
    region: texto(cf.region),
    ciudad: texto(cf.city),
    cp: texto(cf.postalCode),
    zona: texto(cf.timezone),
    lat: typeof cf.latitude === "string" ? cf.latitude : null,
    lon: typeof cf.longitude === "string" ? cf.longitude : null,
    asn: Number.isInteger(cf.asn) ? cf.asn : null,
    compania: texto(cf.asOrganization),
    centro: texto(cf.colo),
    tls: texto(cf.tlsVersion),
    http: texto(cf.httpProtocol),
    idioma: texto(request.headers.get("Accept-Language")),
    agente: texto(request.headers.get("User-Agent")),
  }, 200, { "Cache-Control": "no-store, private" });
}
