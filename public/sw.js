const CACHE_NAME = 'tfoa-shell-v3';
const SHELL = [
  '/',
  '/index.html',
  '/espace',
  '/commander',
  '/paiement',
  '/admin',
  '/404.html',
  '/css/styles.css',
  '/js/api.js',
  '/js/ui.js',
  '/js/utils.js',
  '/js/app.js',
  '/js/commander.js',
  '/js/espace.js',
  '/js/paiement.js',
  '/js/admin.js',
  '/manifest.webmanifest',
  '/assets/logo.svg',
  '/assets/logo-mark.svg',
  '/assets/icons.svg',
  '/assets/icon-192.png',
  '/assets/icon-512.png',
  '/assets/lot-alimentaire.svg',
  '/assets/lot-electromenagers.svg',
  '/assets/lot-fetes.svg',
  '/assets/lot-crochet.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function networkFirst(request, fallback) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    return (await cache.match(request)) || (await cache.match(fallback));
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  return cached || network || new Response('', { status: 504 });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname === '/api/tontines' || url.pathname.startsWith('/api/tontines/')) {
    event.respondWith(networkFirst(request, '/api/tontines'));
    return;
  }
  if (url.pathname.startsWith('/api/')) return;

  if (url.pathname.startsWith('/js/') || url.pathname.startsWith('/css/')) {
    event.respondWith(networkFirst(request));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, '/index.html'));
    return;
  }

  event.respondWith(staleWhileRevalidate(request));
});
