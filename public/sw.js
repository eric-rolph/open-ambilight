/* Open Ambilight Offline-First Service Worker */
// A changed bundle list updates this worker, including the optional audio mixer.
self.studioAssets = [];
try { importScripts('./studio-precache.js'); } catch { /* source-only development */ }
const CACHE_NAME = 'open-ambilight-offline-v18';
const CORE_SHELL = ['./', './index.html', './classic.html', './follow.html', './walls.html', './studio.svg', './manifest.json', './assets/favicon.svg', './favicon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll([...CORE_SHELL, ...self.studioAssets]))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('open-ambilight-offline-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (data && data.type === 'CACHE_ASSETS' && Array.isArray(data.urls)) {
    event.waitUntil(
      caches.open(CACHE_NAME).then((cache) =>
        Promise.all(
          data.urls.map((u) =>
            fetch(u)
              .then((res) => (res && res.ok ? cache.put(u, res) : undefined))
              .catch(() => undefined)
          )
        )
      )
    );
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Never intercept cross-origin requests (e.g., LAN WLED, localhost bridge) or local API routes
  if (url.origin !== self.location.origin || url.pathname.includes('/api/')) {
    return;
  }

  event.respondWith(
    fetch(req)
      .then((networkRes) => {
        if (networkRes && networkRes.ok && networkRes.type === 'basic') {
          const copy = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => undefined);
        }
        return networkRes;
      })
      .catch(async () => {
        // Vite serves static bundles with Vary: Origin. Precache requests lack the
        // module loader's Origin header. Only ignore Vary for local build assets.
        const asset = url.pathname.startsWith(new URL('./assets/', self.location.href).pathname);
        const cached = await caches.match(req, { ignoreVary: asset });
        if (cached) return cached;
        if (req.mode === 'navigate') {
          const fallback = (await caches.match('./index.html')) || (await caches.match('./'));
          if (fallback) return fallback;
        }
        return new Response('Offline — open once while online to cache Open Ambilight.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain' },
        });
      })
  );
});
