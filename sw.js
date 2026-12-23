// FORGE service worker
// Bump CACHE_VERSION on every deploy, here AND in the ?v= on every css and js
// line of index.html (tests/v0611-sw.spec.js checks both). Phones only pick up
// a deploy when this number changes.
//
// How it works since v0.61.1 (it was network first, with no time limit, so a
// stalled signal left the app hanging while a good copy sat on the phone):
//   - The app opens from the copy saved on the phone, and never waits for the
//     network. Opening it also has the browser look for a new sw.js.
//   - A new one downloads the whole release into a cache of its own, waits
//     until the open page has loaded (app.js then sends SKIP_WAITING) and takes
//     over. The next open is the new release.
//   - Old and new files never mix. A release's files come only from its own
//     cache, and a page asks for its css and js by version (?v=79), so a page
//     caught loading during a takeover still gets the version it started with.
//     That is why the cache before this one is kept.
const CACHE_VERSION = 'v79';
const CACHE_NAME = 'forge-' + CACHE_VERSION;

const ASSETS = [
  './',
  './index.html',
  './css/styles.css',
  './css/figures.css',
  './css/icons.css',
  './fonts/barlow-condensed-latin-500-normal.woff2',
  './fonts/barlow-condensed-latin-600-normal.woff2',
  './fonts/barlow-condensed-latin-700-normal.woff2',
  './fonts/barlow-latin-400-normal.woff2',
  './fonts/barlow-latin-500-normal.woff2',
  './fonts/barlow-latin-600-normal.woff2',
  './fonts/jetbrains-mono-latin-400-normal.woff2',
  './fonts/jetbrains-mono-latin-500-normal.woff2',
  './fonts/jetbrains-mono-latin-700-normal.woff2',
  './fonts/jetbrains-mono-latin-800-normal.woff2',
  './js/config.js',
  './js/data.js',
  './js/programs.js',
  './js/coach-text.js',
  './js/figures.js',
  './js/moves.js',
  './js/app.js',
  './manifest.json',
  './icon-192.png',
  './favicon-32.png'
];

const HOME = new URL('./', self.location).pathname;
// The app's own files, by full path. Pages, code and the manifest come only
// from a release's cache; icons and fonts are also refreshed as they are used.
const LISTED = new Set(ASSETS.map(a => new URL(a, self.location).pathname));
function isAppCode(url) {
  return url.origin === self.location.origin && LISTED.has(url.pathname) &&
         (url.pathname === HOME || /\.(html|js|css|json)$/.test(url.pathname));
}

// 'reload' skips the browser's own cache: GitHub Pages lets it keep files for
// ten minutes, and a stale one saved here would stay for the whole release. If
// the server still hands out the last release's page, the install fails and the
// phone stays on what it has until the next open tries again.
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(ASSETS.map(a => new Request(a, { cache: 'reload' })));
    const page = await cache.match('./index.html');
    if (!(await page.text()).includes('?v=' + CACHE_VERSION.slice(1) + '"')) throw new Error('index.html is from another release');
  })());
});

// Keeps this release and the one before it.
self.addEventListener('activate', e => {
  const num = k => Number((/^forge-v(\d+)$/.exec(k) || [])[1]) || 0;
  e.waitUntil((async () => {
    const others = (await caches.keys()).filter(k => k !== CACHE_NAME);
    const last = others.filter(k => num(k) < num(CACHE_NAME)).sort((a, b) => num(b) - num(a))[0];
    await Promise.all(others.filter(k => k !== last).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// One file of one release: the saved copy. The network is only for a file that
// isn't there (the phone cleared it), and what it brings is saved again.
async function fromRelease(url) {
  const v = url.searchParams.get('v');
  const cacheName = v ? 'forge-v' + v : CACHE_NAME;
  const saved = await caches.match(url.origin + url.pathname, { cacheName: cacheName, ignoreSearch: true });
  if (saved) return saved;
  const response = await fetch(new Request(url.href, { cache: 'no-store', credentials: 'same-origin' }));
  if (response.status === 200) {
    const clone = response.clone();
    caches.open(cacheName).then(cache => cache.put(url.origin + url.pathname, clone)).catch(() => {});
  }
  return response;
}

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;

  const url = new URL(e.request.url);
  if (isAppCode(url)) {
    e.respondWith(fromRelease(url));
    return;
  }
  if (e.request.mode === 'navigate') return;   // not a page of the app

  // CACHE FIRST for static assets, refreshed quietly in the background.
  e.respondWith(
    caches.match(e.request, { cacheName: CACHE_NAME }).then(cached => {
      const fetchPromise = fetch(e.request).then(response => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(e.request, clone));
        }
        return response;
      }).catch(() => cached);
      return cached || fetchPromise;
    })
  );
});

// app.js posts {type:'SKIP_WAITING'} once the page that is open has loaded all
// of its files, so this release may take over.
self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});
