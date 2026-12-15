const CACHE_NAME = 'africart-shell-v121-boot-diagnostic-20261215';
const APP_SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg', '/assets/africart-home-banner.webp?v=africart-banner-20261212', '/africard-kyc-date-picker.css', '/africard-kyc-date-picker.js', '/africard-admin-performance.css', '/africard-admin-performance.js', '/africard-admin-crypto-margin.css', '/africard-admin-crypto-margin.js'];
self.addEventListener('message', event => { if (event.data?.type === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  const networkRequest = (request.mode === 'navigate' || request.destination === 'document') ? new Request(request, { cache: 'no-store' }) : request;
  event.respondWith(fetch(networkRequest).then(response => {
    if (response && response.ok) { const copy = response.clone(); caches.open(CACHE_NAME).then(cache => cache.put(request, copy)); }
    return response;
  }).catch(async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    // Ne jamais renvoyer index.html à la place d'une image ou d'un autre fichier statique.
    if (request.mode === 'navigate' || request.destination === 'document') return caches.match('/index.html');
    return Response.error();
  }));
});