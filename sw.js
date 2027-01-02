// After Dark offline cache. Pages load from the cache first, then the network.
const CACHE = 'after-dark-v8';
const ASSETS = [
  './', 'index.html', 'pond.html', 'rain.html', 'snow.html', 'harbor.html',
  'visitor.js', 'scene.css', 'manifest.webmanifest', 'icon.svg',
  'icon-192.png', 'icon-512.png',
];

// Store each file as a clean 200 response, so a redirect from the host never blocks offline use.
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then(async (c) => {
      await Promise.all(ASSETS.map(async (url) => {
        const res = await fetch(url);
        if (!res.ok) throw new Error('cache miss: ' + url);
        const clean = res.redirected
          ? new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers })
          : res;
        await c.put(url, clean);
      }));
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Ignore query strings and Vary headers so a cached file matches its request offline.
const MATCH = { ignoreSearch: true, ignoreVary: true };

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // weather calls go to the network only
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      let hit = await caches.match(req, MATCH);
      if (!hit) {
        // a clean address such as /pond maps to the cached pond.html
        const path = url.pathname.replace(/^\/+/, '');
        if (path && path.indexOf('.') === -1) hit = await caches.match(path + '.html', MATCH);
      }
      if (!hit) hit = await caches.match('index.html', MATCH);
      return hit || fetch(req);
    })());
    return;
  }
  e.respondWith(
    caches.match(req, MATCH).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      });
    })
  );
});
