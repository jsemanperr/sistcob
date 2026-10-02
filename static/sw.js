const CACHE = 'pos-tienda-v6';
const APP_SHELL = ['/', '/tienda', '/static/style.css', '/static/app.js?v=20261002-notification-switch', '/static/tienda.css?v=20261002-push', '/static/tienda.js?v=20261002-push', '/static/manifest.webmanifest', '/static/icon.svg'];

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
