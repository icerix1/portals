// Service worker: lets the game be installed and opened without a connection.
// The network is tried first so a new version always wins when online; the
// cache is only the fallback.
const CACHE = 'puffgate-v23';
const CORE = [
  './', 'index.html', 'style.css', 'manifest.webmanifest',
  'src/main.js', 'src/world.js', 'src/portals.js', 'src/bot.js', 'src/fighter.js', 'src/weapons.js', 'src/physics.js', 'src/audio.js', 'src/net.js', 'src/look.js', 'src/sketch.js',
  'vendor/three.module.min.js',
  'fonts/barlow-condensed-latin-500-normal.woff2', 'fonts/barlow-condensed-latin-600-normal.woff2',
  'fonts/barlow-condensed-latin-700-normal.woff2', 'fonts/barlow-condensed-latin-800-normal.woff2',
  'fonts/barlow-condensed-latin-800-italic.woff2', 'fonts/barlow-latin-400-normal.woff2',
  'fonts/barlow-latin-500-normal.woff2', 'fonts/barlow-latin-600-normal.woff2',
  'icons/icon-192.png', 'icons/icon-512.png',
  'audio/menu.mp3', 'audio/battle.mp3',
  'fonts/patrick-hand-latin-400-normal.woff2', 'fonts/caveat-brush-latin-400-normal.woff2',
  'fonts/fredoka-latin-500-normal.woff2', 'fonts/fredoka-latin-600-normal.woff2', 'fonts/fredoka-latin-700-normal.woff2',
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).catch(() => {}));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // Vercel's own endpoints (analytics) go straight to the network.
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/_vercel/')) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        // Only whole answers are kept: partial (ranged) ones cannot be cached.
        if (res.status === 200) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./'))),
  );
});
