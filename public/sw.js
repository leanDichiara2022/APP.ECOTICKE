const CACHE_NAME = 'ecoticke-v3';
const urlsToCache = [
  '/',
  '/index.html',
  '/main.html',
  '/css/index.css',
  '/css/main.css',
  '/js/pwa-update.js',
  '/images/TickECO-Photoroom.png'
];

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        return cache.addAll(urlsToCache);
      })
  );
});

// Eliminar cachés viejas
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.map(cache => {
          if (cache !== CACHE_NAME) {
            return caches.delete(cache);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  // Ignorar peticiones que no sean GET (como POST de subida de archivos o AFIP)
  if (event.request.method !== 'GET') {
    return;
  }

  // Network First strategy
  event.respondWith(
    fetch(event.request)
      .then(response => {
        // Clonar para guardar en caché
        if (response && response.status === 200 && response.type === 'basic') {
          const responseToCache = response.clone();
          caches.open(CACHE_NAME).then(cache => {
            cache.put(event.request, responseToCache);
          });
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});

// Escuchar mensaje desde la UI para saltar la espera
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
