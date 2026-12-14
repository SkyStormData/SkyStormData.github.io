const CACHE_NAME = 'skystorm-shell-v1';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './forecast.css',
  './hrhdrr.css',
  './location.css',
  './brand-background.css',
  './weather-map-layers.js',
  './warning-geometry.js',
  './location-alerts.js',
  './app.js',
  './chatty-api.js',
  './forecast.js',
  './pwa.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(names => Promise.all(
        names.filter(name => name.startsWith('skystorm-shell-') && name !== CACHE_NAME)
          .map(name => caches.delete(name))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cachedPage = await caches.match(request);
        if (cachedPage) return cachedPage;
        if (url.pathname === new URL('./', self.location.href).pathname ||
            url.pathname.endsWith('/index.html')) {
          const cachedHome = await caches.match('./index.html');
          if (cachedHome) return cachedHome;
        }
        return new Response('This page is unavailable offline.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      })
    );
    return;
  }

  const isAppShellAsset = APP_SHELL.some(path => new URL(path, self.location.href).pathname === url.pathname);
  if (!isAppShellAsset) return;

  event.respondWith(
    caches.match(request).then(cached => cached || fetch(request))
  );
});
