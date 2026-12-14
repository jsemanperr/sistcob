// Service worker: la app abre aunque no haya internet (las ventas se encolan en la página).
const CACHE = 'pos-pro-__VERSION__';
const BASE = ['/', '/index.html', '/css/app.css?v=__VERSION__', '/css/ticket.css?v=__VERSION__', '/css/cliente.css?v=__VERSION__', '/cliente.html', '/icono.svg', '/manifest.webmanifest',
  ...['app', 'core', 'venta', 'caja', 'ventas', 'ticket', 'productos', 'inventario', 'clientes', 'promociones', 'reportes', 'admin', 'bo-comun', 'ticket-publico', 'denominaciones', 'telegram', 'datos-prueba', 'cliente', 'inicio', 'paleta', 'gastos', 'etiquetas', 'verificador', 'barras', 'qr', 'arte-dinero', 'animar'].map((m) => `/js/${m}.js?v=__VERSION__`)];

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
  const guardar = (resp) => {
    if (resp.ok) { const copia = resp.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); }
    return resp;
  };
  // Con versión (?v=) el archivo nunca cambia: primero caché. Sin versión: primero red, y la caché solo si no hay internet.
  if (url.searchParams.has('v')) e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request).then(guardar)));
  else e.respondWith(fetch(e.request).then(guardar).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
