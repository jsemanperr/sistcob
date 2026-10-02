const CACHE = 'pos-tienda-v3';
const APP_SHELL = ['/', '/tienda', '/static/style.css', '/static/app.js?v=20261002-alertas', '/static/tienda.css?v=20261002', '/static/tienda.js?v=20261002', '/static/manifest.webmanifest', '/static/icon.svg'];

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
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const current = clients.find((client) => 'focus' in client);
      return current ? current.focus() : self.clients.openWindow('/');
    })
  );
});
