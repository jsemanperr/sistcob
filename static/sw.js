const CACHE = 'pos-tienda-v14';
const APP_SHELL = ['/', '/tienda', '/static/style.css?v=20261214-seg', '/static/app.js?v=20261214-seg', '/static/tienda.css?v=20261214-seg', '/static/tienda.js?v=20261214-seg', '/static/productos/producto.svg', '/static/registro-sw.js', '/static/manifest.webmanifest', '/static/icon.svg', '/static/icon-maskable.svg', '/static/icon-192.png', '/static/icon-512.png', '/static/icon-maskable-512.png', '/static/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('pos-tienda-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  // Fuentes y librerías de otros dominios las maneja el navegador directo.
  if (url.origin !== self.location.origin) return;
  // Las ilustraciones de productos casi nunca cambian: primero caché, luego red.
  if (url.origin === self.location.origin && url.pathname.startsWith('/static/productos/')) {
    event.respondWith(
      caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      }))
    );
    return;
  }
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (error) {
    console.error('Se recibió una notificación push con formato inválido.', error);
    return;
  }
  event.waitUntil(self.registration.showNotification(data.title || 'POS Virtual', {
    body: data.body || 'Hay un nuevo movimiento en tu tienda.',
    icon: '/static/icon.svg',
    badge: '/static/icon.svg',
    data: { url: data.url || '/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destination = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const current = clients.find((client) => client.url.startsWith(self.location.origin) && 'focus' in client);
      if (current) {
        current.navigate(destination);
        return current.focus();
      }
      return self.clients.openWindow(destination);
    })
  );
});
