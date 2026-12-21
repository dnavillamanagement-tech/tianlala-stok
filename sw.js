/* Service worker: menyimpan "cangkang" aplikasi agar halaman tetap terbuka walau sinyal hilang.
 * Strategi: jaringan dulu, cadangan dari simpanan. Jadi pembaruan kode selalu terambil bila ada sinyal.
 * Permintaan ke API Apps Script (beda origin) tidak disentuh sama sekali. */
const PREFIX = 'stok-cangkang-';
const CACHE = PREFIX + 'v2:' + self.registration.scope; // per aplikasi, supaya dua outlet di satu akun GitHub Pages tidak saling menghapus
const SHELL = ['./', 'index.html', 'css/app.css', 'js/core.js', 'js/config.js', 'js/app.js', 'manifest.webmanifest', 'favicon.png', 'logo-mark.png', 'icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith(PREFIX) && k.endsWith(self.registration.scope) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin !== self.location.origin) return;
  e.respondWith(
    fetch(r).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); }
      return res;
    }).catch(() => caches.match(r).then(m => m || caches.match('index.html')))
  );
});
