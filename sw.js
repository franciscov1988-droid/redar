/* ============================================================
   sw.js — service worker de Radar Científico
   Cachea la app para que abra sin conexión; las consultas a las
   APIs siempre salen a la red (nunca se sirven de caché vieja).
   ============================================================ */
const CACHE = 'radar-cientifico-v1';
const SHELL = [
  './',
  './index.html',
  './css/styles.css',
  './js/store.js',
  './js/sources.js',
  './js/export.js',
  './js/app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', ev => {
  ev.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(SHELL).catch(() => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', ev => {
  ev.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', ev => {
  const req = ev.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  /* Peticiones a otros dominios (las APIs): solo red. */
  if (url.origin !== location.origin) return;

  /* Navegación: red primero, caché como respaldo. */
  if (req.mode === 'navigate') {
    ev.respondWith(
      fetch(req).then(res => {
        caches.open(CACHE).then(c => c.put('./index.html', res.clone()));
        return res;
      }).catch(() => caches.match('./index.html'))
    );
    return;
  }

  /* Recursos propios: caché primero y actualización en segundo plano. */
  ev.respondWith(
    caches.match(req).then(hit => {
      const net = fetch(req).then(res => {
        if (res && res.ok) caches.open(CACHE).then(c => c.put(req, res.clone()));
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});

/* Mensaje de la app para forzar actualización del service worker */
self.addEventListener('message', ev => {
  if (ev.data === 'skip-waiting') self.skipWaiting();
});

/* Revisión periódica en segundo plano (solo navegadores compatibles).
   Si hay una pestaña abierta, le pedimos que haga la revisión;
   si no, dejamos un aviso para que el usuario abra la app. */
self.addEventListener('periodicsync', ev => {
  if (ev.tag !== 'radar-digest') return;
  ev.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (clients.length) {
      clients.forEach(c => c.postMessage({ type: 'run-digest' }));
      return;
    }
    if (self.registration.showNotification && Notification.permission === 'granted') {
      await self.registration.showNotification('Radar Científico', {
        body: 'Toca para revisar las novedades de tus temas.',
        icon: './icons/icon-192.png', badge: './icons/icon-192.png',
        tag: 'radar-reminder', data: { url: './index.html#novedades' }
      });
    }
  })());
});

self.addEventListener('notificationclick', ev => {
  ev.notification.close();
  const target = (ev.notification.data && ev.notification.data.url) || './index.html#novedades';
  ev.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) { c.postMessage({ type: 'run-digest' }); return c.focus(); } }
    return self.clients.openWindow(target);
  })());
});
