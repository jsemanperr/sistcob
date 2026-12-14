// POS Pro — Cloudflare Worker + D1
import { HttpError, json, CABECERAS_SEGURIDAD } from './lib.js';
import { manejarApi } from './api.js';
import { ASSETS } from './assets.gen.js';
import { cronTelegram } from './telegram.js';
import { cronSimulacion } from './simulacion.js';

function conCabeceras(resp) {
  const r = new Response(resp.body, resp);
  for (const [k, v] of Object.entries(CABECERAS_SEGURIDAD)) if (!r.headers.has(k)) r.headers.set(k, v);
  return r;
}

function servirArchivo(ruta, request) {
  let a = ASSETS[ruta];
  // Rutas de la SPA y del ticket público caen en index.html / ticket.html
  if (!a && ruta.startsWith('/t/')) a = ASSETS['/ticket.html'];
  if (!a && !ruta.includes('.')) a = ASSETS['/index.html'];
  if (!a) return new Response('No encontrado', { status: 404 });
  const etag = `"${a.hash}"`;
  // Solo lo que lleva ?v= (versión) se guarda un año; lo demás se revalida con ETag en cada carga.
  const cache = new URL(request.url).searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'no-cache';
  if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': cache } });
  return new Response(a.cuerpo, { headers: { 'Content-Type': a.tipo, ETag: etag, 'Cache-Control': cache } });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // http → https y www → dominio principal
    if (url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    if (url.hostname.startsWith('www.')) {
      url.hostname = url.hostname.slice(4);
      return Response.redirect(url.toString(), 301);
    }
    try {
      if (url.pathname.startsWith('/api/')) return conCabeceras(await manejarApi(request, env, url, ctx));
      if (request.method !== 'GET' && request.method !== 'HEAD') return conCabeceras(new Response('Método no permitido', { status: 405 }));
      if (url.pathname === '/robots.txt') return conCabeceras(new Response('User-agent: *\nDisallow: /\n', { headers: { 'Content-Type': 'text/plain' } }));
      return conCabeceras(servirArchivo(url.pathname === '/' ? '/index.html' : url.pathname, request));
    } catch (e) {
      if (e instanceof HttpError) return conCabeceras(json({ error: e.message, ...e.extra }, e.status));
      console.error('Error no controlado', e?.stack || e);
      return conCabeceras(json({ error: 'Error interno, intenta de nuevo' }, 500));
    }
  },
  // Cada hora: manda el resumen del día por Telegram a la hora configurada.
  async scheduled(evento, env, ctx) {
    ctx.waitUntil(cronTelegram(env).catch((e) => console.error('cron', e?.stack || e)));
    ctx.waitUntil(cronSimulacion(env).catch((e) => console.error('simulacion', e?.stack || e)));
  },
};
