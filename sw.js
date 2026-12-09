const cacheName = 'fileqr-web-v5';
const assets = ['./', './app.css', './index.html', './receiver.mjs', './decoder-worker.mjs', './hcc-decoder.mjs', './jab-web.js', './protocol.mjs', './jsQR.js', './encoder.html', './encoder.mjs', './encoder-worker.mjs', './fileqr-web.js'];
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(assets)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !assets.some(asset => new URL(asset, self.registration.scope).href === event.request.url)) return;
  event.respondWith(caches.open(cacheName).then(async cache => await cache.match(event.request) || fetch(event.request)));
});
