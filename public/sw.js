// The build supplies SHA-256 integrity metadata for the published files only.
// A missing or malformed index must fail installation and preserve the working version.
importScripts('./studio-precache.js');
const { revision, assets } = self.studioPrecache;
const scope = self.registration.scope;
const prefix = 'open-ambilight:studio:' + encodeURIComponent(scope) + ':';
const name = prefix + revision;
const paths = Object.keys(assets);
if (
  !/^[0-9a-f]{64}$/.test(revision) ||
  !assets['index.html'] ||
  paths.some(
    (path) =>
      !/^(?:assets\/|extras\/)?[\w.-]+$/.test(path) ||
      !/^sha256-[A-Za-z0-9+/]{43}=$/.test(assets[path].integrity) ||
      !Number.isSafeInteger(assets[path].size) ||
      assets[path].size <= 0,
  )
)
  throw Error('Invalid Studio asset index.');
const files = new Map(paths.map((path) => [new URL(path, scope).href, path]));
const bytes = paths.reduce((sum, path) => sum + assets[path].size, 0);

function populate(cache, entries) {
  // addAll commits the batch atomically. SRI rejects a stale shell, a 200 HTML
  // fallback in place of a worker and incomplete transfers.
  return cache.addAll(
    entries.map(
      (path) =>
        new Request(new URL(path, scope), {
          integrity: assets[path].integrity,
          credentials: 'omit',
          mode: 'same-origin',
          redirect: 'error',
          cache: 'no-cache',
          referrerPolicy: 'no-referrer',
        }),
    ),
  );
}

self.addEventListener('install', (event) => {
  // Never force a new revision onto a running show. Existing controlled
  // windows keep their own matching JS, lazy panels and workers until closed.
  event.waitUntil(caches.open(name).then((cache) => populate(cache, paths)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      for (const key of keys) {
        if (key.startsWith(prefix) && key !== name) await caches.delete(key);
        // Earlier versions had a single name across an entire origin. Only
        // remove such a cache if all its records belong to this installation.
        if (/^open-ambilight-offline-v\d+$/.test(key)) {
          const entries = await (await caches.open(key)).keys();
          if (
            entries.some((entry) => entry.url === scope) &&
            entries.every((entry) => entry.url.startsWith(scope))
          )
            await caches.delete(key);
        }
      }
      await self.clients.claim();
    })(),
  );
});

async function verify() {
  const cache = await caches.open(name);
  const failed = [];
  // Sequential reads bound peak memory even for the optional vision runtime.
  for (const path of paths) {
    const entry = await cache.match(new URL(path, scope), { ignoreVary: true });
    if (entry?.status === 200) {
      try {
        const data = await entry.arrayBuffer();
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
        if (
          data.byteLength === assets[path].size &&
          'sha256-' + btoa(String.fromCharCode(...hash)) === assets[path].integrity
        )
          continue;
      } catch {
        /* Reinstall unreadable entries. */
      }
    }
    failed.push(path);
  }
  if (failed.length) await populate(cache, failed);
  return failed.length;
}
let verification;
async function inventory(repair) {
  let restored = 0;
  if (repair) {
    verification ??= verify().finally(() => {
      verification = undefined;
    });
    restored = await verification;
  }
  const entries = await (await caches.open(name)).keys();
  const present = new Set(entries.map((r) => r.url));
  const missing = [...files.keys()].filter((key) => !present.has(key)).length;
  return { revision, bytes, count: paths.length, missing, restored };
}
self.addEventListener('message', (event) => {
  const port = event.ports[0],
    action = event.data?.type;
  if (!port || !['STUDIO_INVENTORY', 'STUDIO_VERIFY'].includes(action)) return;
  event.waitUntil(
    inventory(action === 'STUDIO_VERIFY').then(
      (data) => port.postMessage(data),
      () => port.postMessage({ error: true }),
    ),
  );
});

async function seek(response, range, size) {
  const parts = /^bytes=(\d{0,16})-(\d{0,16})$/i.exec(range.trim());
  // Unrecognized or multiple ranges can fall back to a full representation.
  if (!parts || (!parts[1] && !parts[2])) return response;
  const start = parts[1] ? Number(parts[1]) : Math.max(0, size - Number(parts[2]));
  const end = parts[1] && parts[2] ? Math.min(size - 1, Number(parts[2])) : size - 1;
  if (start > end)
    return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
  const headers = new Headers(response.headers);
  headers.delete('Content-Encoding');
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  headers.set('Content-Length', String(end - start + 1));
  const blob = await response.blob();
  return new Response(blob.slice(start, end + 1, blob.type), { status: 206, headers });
}

async function serve(path, request) {
  const key = new URL(path, scope);
  // Match the exact build cache only. Module fetches can set Origin even
  // though the install request did not, so Vary is ignored for this list.
  const cached = await caches.match(key, { cacheName: name, ignoreVary: true }).catch(() => undefined);
  if (!cached) {
    // Keep the page usable when browser storage was evicted. Recovery is
    // explicit through Verify in Show file, never via arbitrary runtime URLs.
    return fetch(request).catch(
      () =>
        new Response('Studio file missing. Reconnect and check offline files.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        }),
    );
  }
  const range = request.headers.get('Range');
  if (range && !request.headers.has('If-Range') && path.endsWith('.mp3'))
    return seek(cached, range, assets[path].size);
  return cached;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope) || request.headers.has('Authorization'))
    return;
  const url = new URL(request.url);
  if (request.mode === 'navigate') url.search = '';
  const path = url.href === scope && request.mode === 'navigate' ? 'index.html' : files.get(url.href);
  if (!path || (request.mode === 'navigate' && !path.endsWith('.html') && request.url !== url.href)) return;
  event.respondWith(serve(path, request));
});
