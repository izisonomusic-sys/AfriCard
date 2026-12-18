/* AfriCart PWA service worker: installation non bloquante et navigation avec secours rapide. */
const CACHE_NAME = 'africart-shell-v127-single-auth-router-20261218';
const CORE_SHELL = '/index.html';
const OPTIONAL_SHELL = [
  '/', '/manifest.webmanifest', '/icon.svg',
  '/assets/africart-home-banner.webp?v=africart-banner-20261212',
  '/africard-kyc-date-picker.css', '/africard-kyc-date-picker.js',
  '/africard-admin-performance.css', '/africard-admin-performance.js',
  '/africard-admin-crypto-margin.css', '/africard-admin-crypto-margin.js'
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
      const response = await withTimeout(fetch(request), 6000, 'Asset timeout');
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
