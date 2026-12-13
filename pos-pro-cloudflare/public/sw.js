// Service worker: la app abre aunque no haya internet (las ventas se encolan en la página).
const CACHE = 'pos-pro-__VERSION__';
const BASE = ['/', '/index.html', '/css/app.css?v=__VERSION__', '/css/ticket.css?v=__VERSION__', '/icono.svg', '/manifest.webmanifest',
  ...['app', 'core', 'venta', 'caja', 'ventas', 'ticket', 'productos', 'inventario', 'clientes', 'promociones', 'reportes', 'admin', 'bo-comun', 'ticket-publico'].map((m) => `/js/${m}.js?v=__VERSION__`)];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('/index.html')));
    return;
  }
  e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request).then((resp) => {
    if (resp.ok) { const copia = resp.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); }
    return resp;
  })));
});
