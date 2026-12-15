const CACHE_NAME = 'africart-shell-v122-navigation-fallback-20261215';
const CORE_SHELL = ['/index.html'];
const OPTIONAL_SHELL = ['/', '/manifest.webmanifest', '/icon.svg', '/assets/africart-home-banner.webp?v=africart-banner-20261212', '/africard-kyc-date-picker.css', '/africard-kyc-date-picker.js', '/africard-admin-performance.css', '/africard-admin-performance.js', '/africard-admin-crypto-margin.css', '/africard-admin-crypto-margin.js'];
self.addEventListener('message', event => { if (event.data?.type === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(CORE_SHELL);
    await Promise.all(OPTIONAL_SHELL.map(async url => { try { await cache.add(url); } catch (error) { console.warn('AfriCart optional cache skipped:', url, error); } }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  const isNavigation = request.mode === 'navigate' || request.destination === 'document';
  const networkRequest = isNavigation ? new Request(request, { cache: 'no-store' }) : request;
  if (isNavigation) {
    event.respondWith((async () => {
      try {
        const response = await Promise.race([
          fetch(networkRequest),
          new Promise((_, reject) => setTimeout(() => reject(new Error('Navigation network timeout')), 7000))
        ]);
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put('/index.html', copy)).catch(error => console.warn('AfriCart page cache:', error));
        }
        return response;
      } catch (error) {
        return (await caches.match(request)) || (await caches.match('/index.html')) || new Response('AfriCart est temporairement indisponible. Vérifiez votre connexion puis relancez l’application.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
    })());
    return;
  }
  event.respondWith(fetch(networkRequest).then(response => {
    if (response && response.ok) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(error => console.warn('AfriCart asset cache:', error));
    }
    return response;
  }).catch(async () => (await caches.match(request)) || Response.error()));
});
