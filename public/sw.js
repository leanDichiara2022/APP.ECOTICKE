// EcoTicke Service Worker
// - Red primero para páginas y archivos propios (siempre la versión más nueva si hay internet).
// - Copia en caché solo como respaldo sin conexión.
// - NO intercepta: el conector local (localhost:3005), la API, los comprobantes,
//   version.json ni nada de otros dominios (AdSense, fuentes, WhatsApp).
const CACHE_NAME = 'ecoticke-v5';
const PRECACHE = [
  '/',
  '/css/index.css',
  '/css/main.css',
  '/js/pwa-update.js',
  '/images/TickECO-Photoroom.png',
  '/images/TickECO-icon-white.png'
];

self.addEventListener('install', (event) => {
  // Activación inmediata: la estrategia es "red primero", así que no rompe nada
  // y deja de interceptar el conector local cuanto antes.
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE)).catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

function bypass(request) {
  if (request.method !== 'GET') return true;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return true; // localhost:3005, AdSense, fuentes, etc.
  if (url.pathname.startsWith('/api/')) return true;
  if (url.pathname.startsWith('/generated_pdfs/')) return true;
  if (url.pathname.startsWith('/uploads/')) return true;
  if (url.pathname.startsWith('/downloads/')) return true;
  if (url.pathname === '/version.json' || url.pathname === '/sw.js') return true;
  if (request.headers.get('accept') === 'text/event-stream') return true;
  return false;
}

self.addEventListener('fetch', (event) => {
  if (bypass(event.request)) return; // el navegador lo maneja directo (más rápido)

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((r) => r || caches.match('/')))
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});
