const CACHE = 'iolite-s27';
const SHELL = ['./', 'index.html', 'sync.js', 'libsync.js', 'store.js', 'ingest.js', 'learn.js', 'qbank.js', 'digest.js', 'firebase-config.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
const EXT = u => u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com' || (u.hostname === 'www.gstatic.com' && u.pathname.startsWith('/firebasejs/'));
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.allSettled(SHELL.map(u => c.add(new Request(u, { cache: 'reload' }))))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
const trimData = c => c.keys().then(ks => {
  const d = ks.filter(k => new URL(k.url).pathname.indexOf('/data/') !== -1);
  if (d.length > 40) return Promise.all(d.slice(0, d.length - 40).map(k => c.delete(k)));
  return null;
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url), same = u.origin === location.origin;
  if (!same && !EXT(u)) return;
  const isData = same && u.pathname.indexOf('/data/') !== -1;
  const put = res => { if (res && (res.status === 200 || res.type === 'opaque')) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(r, cp).then(() => (isData ? trimData(c) : null))).catch(() => null); } return res; };
  if (same) {
    if (isData) {
      e.respondWith(fetch(r).then(put).catch(() => caches.match(r, { ignoreSearch: true }).then(m => m || Response.error())));
      return;
    }
    e.respondWith(fetch(r).then(put).catch(() => caches.match(r, { ignoreSearch: true }).then(m => m || (r.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
  } else {
    e.respondWith(caches.match(r).then(m => m || fetch(r).then(put)));
  }
});
