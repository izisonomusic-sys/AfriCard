const CACHE_NAME = 'africart-shell-v98';
const APP_SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg', '/africard-kyc-date-picker.css', '/africard-kyc-date-picker.js', '/africard-admin-performance.css', '/africard-admin-performance.js', '/africard-admin-crypto-margin.css', '/africard-admin-crypto-margin.js'];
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
  event.respondWith(fetch(request).then(response => {
    if (response && response.ok) { const copy = response.clone(); caches.open(CACHE_NAME).then(cache => cache.put(request, copy)); }
    return response;
  }).catch(() => caches.match(request).then(cached => cached || caches.match('/index.html'))));
});