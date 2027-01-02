/* StatMed service worker — offline app shell, safe versioned updates.
   Data files are never cached or sent anywhere; only the app's own
   static files are stored. SheetJS 0.20.3 is vendored locally and
   precached, so Excel, CSV and all analysis work offline after first load. */
const CACHE = 'statmed-v1.5.0';
const CORE = [
  './', './index.html', './styles.css', './stats.js', './app.js',
  './manifest.webmanifest', './vendor/xlsx.full.min.js',
  './icons/icon-192.png', './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // App shell: cache-first, refresh in background.
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req, { ignoreSearch: true }).then((cached) => {
        const network = fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }).catch(() => cached);
        if (cached) return cached;
        return network.catch(() => req.mode === 'navigate'
          ? caches.match('./index.html') : Response.error());
      })
    );
    return;
  }
  // Cross-origin requests are not cached.
});
