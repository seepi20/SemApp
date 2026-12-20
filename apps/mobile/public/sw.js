/* Service worker de SemApp.
 * - Página: primero red, y si no hay conexión, la última copia.
 * - Archivos con hash de /_expo/static/ e iconos: primero caché (no cambian).
 * - vendor/ (worker y CSS de MapLibre): primero red y, sin conexión, la copia
 *   (no llevan hash: una versión nueva de MapLibre los cambia).
 * - Fase 8, sin conexión: el mapa de OpenFreeMap que ya se ha visto (teselas,
 *   rótulos y estilo) se guarda para poder navegar sin red por zonas ya
 *   vistas (la vista previa encuadra la ruta entera). Máx. MAX_TILES piezas.
 * - APIs (Overpass, rutas, servidor de semáforos): no se tocan; la app tiene
 *   su propia caché de semáforos y, sin servidor, los muestra "sin datos".
 */
const CACHE = 'semapp-v2';
const MAP_CACHE = 'semapp-map-v1';
const MAP_HOST = 'tiles.openfreemap.org';
const MAX_TILES = 1500;

/** Pantallas de la app: su HTML dice qué trozos de JS necesita cada una. */
const PAGES = ['index.html', 'navegar.html', 'preview.html', 'buscar.html', 'ajustes.html', 'cobertura.html'];
const VENDOR = ['vendor/maplibre-gl-worker.mjs', 'vendor/maplibre-gl.css'];

/**
 * Fase 8: al instalar se guardan todas las pantallas y sus scripts, para que
 * "Reanudar ruta" sin red funcione aunque no se haya abierto antes la
 * pantalla de navegación. Si algo falla, no impide instalar.
 */
async function precache() {
  const cache = await caches.open(CACHE);
  const scope = self.registration.scope;
  const assets = new Set(VENDOR.map((p) => new URL(p, scope).href));
  await Promise.all(
    PAGES.map(async (page) => {
      try {
        const res = await fetch(new URL(page, scope).href, { cache: 'no-cache' });
        if (!res.ok) return;
        const html = await res.clone().text();
        if (page === 'index.html') await cache.put(new URL('./', scope).href, res);
        for (const m of html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)) assets.add(new URL(m[1], scope).href);
      } catch {
        // sin red al instalar: se guardará al usarse
      }
    }),
  );
  await Promise.all([...assets].map((u) => cache.add(u).catch(() => {})));
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(precache());
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== MAP_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function put(cacheName, req, res) {
  if (!res || !res.ok) return;
  const copy = res.clone();
  caches.open(cacheName).then((c) => c.put(req, copy));
}

function networkFirst(req, cacheName, fallback) {
  return fetch(req)
    .then((res) => {
      put(cacheName, req, res);
      return res;
    })
    .catch(() => caches.match(req).then((r) => r || (fallback ? fallback() : Response.error())));
}

function cacheFirst(req, cacheName, onStore) {
  return caches.match(req).then(
    (hit) =>
      hit ||
      fetch(req).then((res) => {
        put(cacheName, req, res);
        if (onStore) onStore();
        return res;
      }),
  );
}

let stored = 0;
/** Cada 50 piezas nuevas, borra las más antiguas si se pasa del máximo. */
function trimMap() {
  if (++stored % 50 !== 0) return;
  caches.open(MAP_CACHE).then((c) =>
    c.keys().then((keys) => {
      const extra = keys.length - MAX_TILES;
      for (let i = 0; i < extra; i++) c.delete(keys[i]);
    }),
  );
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.hostname === MAP_HOST) {
    // Estilo y TileJSON cambian con cada versión del mapa: primero red.
    // Teselas, sprites y fuentes llevan versión o no cambian: primero caché.
    const immutable = /\.(pbf|png|webp|json)$/.test(url.pathname) && !url.pathname.startsWith('/styles/');
    event.respondWith(immutable ? cacheFirst(req, MAP_CACHE, trimMap) : networkFirst(req, MAP_CACHE));
    return;
  }

  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req, CACHE, () => caches.match('./')));
    return;
  }

  if (url.pathname.includes('/vendor/')) {
    event.respondWith(networkFirst(req, CACHE));
    return;
  }

  if (url.pathname.includes('/_expo/static/') || url.pathname.includes('/icons/')) {
    event.respondWith(cacheFirst(req, CACHE));
  }
});
