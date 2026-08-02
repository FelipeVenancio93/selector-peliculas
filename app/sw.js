/**
 * Service worker.
 *
 * El objetivo es que la app funcione en modo avión: el catálogo y el motor se
 * cachean en la primera visita y de ahí en más se sirven desde el disco.
 *
 * Los posters NO se precachean (son 800 imágenes de TMDb). Se cachean los que
 * se van viendo, y si no hay red simplemente no aparecen — la recomendación
 * sigue funcionando sin ellos.
 *
 * IMPORTANTE: subir VERSION cada vez que se regenera movies.json, si no el
 * usuario se queda con el catálogo viejo para siempre.
 */
const VERSION = 'v5';
const CACHE_APP = `selector-app-${VERSION}`;
const CACHE_POSTERS = 'selector-posters';
const MAX_POSTERS = 300;

const ESENCIALES = [
  './',
  './index.html',
  './movies.json',
  './bank.json',
  './manifest.json',
  './img/icono.svg',
  './css/estilo.css',
  './js/ui.js',
  './js/engine.js',
  './js/storage.js',
];

self.addEventListener('install', (evento) => {
  evento.waitUntil(
    caches.open(CACHE_APP).then((c) => c.addAll(ESENCIALES)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches
      .keys()
      .then((claves) =>
        Promise.all(
          claves
            .filter((k) => k.startsWith('selector-app-') && k !== CACHE_APP)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

/** Deja el cache de posters bajo control: descarta los más viejos. */
async function podarPosters() {
  const cache = await caches.open(CACHE_POSTERS);
  const claves = await cache.keys();
  if (claves.length <= MAX_POSTERS) return;
  await Promise.all(claves.slice(0, claves.length - MAX_POSTERS).map((k) => cache.delete(k)));
}

self.addEventListener('fetch', (evento) => {
  const { request } = evento;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Posters de TMDb: cache-first, y si no hay red que falle en silencio.
  if (url.hostname === 'image.tmdb.org') {
    evento.respondWith(
      caches.open(CACHE_POSTERS).then(async (cache) => {
        const guardado = await cache.match(request);
        if (guardado) return guardado;
        try {
          const red = await fetch(request);
          if (red.ok) {
            cache.put(request, red.clone());
            podarPosters();
          }
          return red;
        } catch {
          return new Response('', { status: 404 });
        }
      })
    );
    return;
  }

  // Todo lo propio: cache-first (la app no cambia entre versiones del SW).
  evento.respondWith(
    caches.match(request).then(
      (guardado) =>
        guardado ??
        fetch(request).then((red) => {
          if (red.ok && url.origin === location.origin) {
            caches.open(CACHE_APP).then((c) => c.put(request, red.clone()));
          }
          return red;
        })
    )
  );
});
