/* AfriCart PWA service worker: installation non bloquante et navigation avec secours rapide. */
const CACHE_NAME = 'africart-shell-v161-exchange-quote-and-refresh-fix-20261220';
const CORE_SHELL = '/index.html';
const OPTIONAL_SHELL = [
  '/', '/manifest.webmanifest', '/icon.svg',
  '/assets/africart-home-banner.webp?v=africart-dashboard-banner-v67-20261219',
  '/africard-kyc-date-picker.css', '/africard-kyc-date-picker.js',
  '/africard-admin-performance.css', '/africard-admin-performance.js',
  '/africard-admin-crypto-margin.css', '/africard-admin-crypto-margin.js',
  '/africard-exchange-ui-v68.js?v=africard-exchange-ui-v68-layout-20261219',
  '/africard-exchange-review-v2.js?v=africart-exchange-review-v2-20261220'
];
const withTimeout = (promise, ms, label) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(label || 'PWA request timeout')), ms))
]);
self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    /* L'installation ne doit jamais attendre les images, styles ou scripts facultatifs. */
    try {
      const response = await withTimeout(fetch(new Request(CORE_SHELL, { cache: 'no-store' })), 5000, 'Core shell timeout');
      if (response.ok) await cache.put(CORE_SHELL, response);
    } catch (error) {
      console.warn('AfriCart PWA: core shell cache deferred:', error);
    }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('africart-shell-') && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
    /* Préchargement facultatif après activation : aucun effet sur le lancement initial. */
    const cache = await caches.open(CACHE_NAME);
    void Promise.all(OPTIONAL_SHELL.map(async url => {
      try {
        const response = await withTimeout(fetch(url, { cache: 'no-store' }), 5000, 'Optional asset timeout');
        if (response.ok) await cache.put(url, response);
      } catch (error) {
        console.warn('AfriCart optional cache skipped:', url, error);
      }
    }));
  })());
});
self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch (_) { payload = { body: event.data?.text() || '' }; }
  const title = String(payload.title || 'AfriCard');
  const options = {
    body: String(payload.body || 'Vous avez une nouvelle notification.'),
    icon: '/icon.svg',
    badge: '/icon.svg',
    tag: String(payload.tag || payload.id || 'africard-notification'),
    renotify: false,
    data: { url: String(payload.url || '/?notifications=1') }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const raw = String(event.notification.data?.url || '/');
  let target = new URL('/', self.location.origin);
  try { const parsed = new URL(raw, self.location.origin); if (parsed.origin === self.location.origin) target = parsed; } catch (_) {}
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async clients => {
    for (const client of clients) {
      if ('focus' in client) {
        if ('navigate' in client && client.url !== target.href) await client.navigate(target.href);
        return client.focus();
      }
    }
    return self.clients.openWindow(target.href);
  }));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === 'navigate' || request.destination === 'document') {
    event.respondWith((async () => {
      try {
        const response = await withTimeout(fetch(new Request(request, { cache: 'no-store' })), 5000, 'Navigation timeout');
        if (response && response.ok) {
          const copy = response.clone();
          void caches.open(CACHE_NAME).then(cache => cache.put(CORE_SHELL, copy)).catch(error => console.warn('AfriCart page cache:', error));
        }
        return response;
      } catch (error) {
        const cached = await caches.match(CORE_SHELL);
        if (cached) return cached;
        return new Response(
          '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AfriCart</title><body style="font-family:system-ui;padding:24px;color:#145c49"><h2>AfriCart</h2><p>Le chargement du service est momentanément indisponible. Vérifiez votre connexion puis appuyez sur Réessayer.</p><button onclick="location.reload()">Réessayer</button></body></html>',
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      }
    })());
    return;
  }
  event.respondWith((async () => {
    try {
      const response = await withTimeout(fetch(new Request(request, { cache: 'no-store' })), 6000, 'Asset timeout');
      if (response && response.ok) {
        const copy = response.clone();
        void caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(error => console.warn('AfriCart asset cache:', error));
      }
      return response;
    } catch (error) {
      return (await caches.match(request)) || Response.error();
    }
  })());
});
