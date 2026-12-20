/**
 * Carga diferida de MapLibre GL JS (solo web). Fase 8:
 * - El JS (≈1,1 MB) ya iba en un trozo aparte; ahora también el CSS, que
 *   antes era una hoja que bloqueaba el primer pintado de TODAS las páginas
 *   (ajustes y buscar no tienen mapa).
 * - Una sola descarga aunque se monten varios mapas.
 * Worker y CSS se sirven desde public/vendor (scripts/copy-maplibre-worker.js).
 */
type MaplibreModule = typeof import('maplibre-gl');

let loading: Promise<MaplibreModule> | null = null;

function loadCss(href: string): Promise<void> {
  return new Promise((resolve) => {
    if (document.querySelector('link[data-semapp-maplibre]')) return resolve();
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.setAttribute('data-semapp-maplibre', '');
    // Sin CSS el mapa funciona (solo se ven peor los controles): no bloquear.
    link.onload = () => resolve();
    link.onerror = () => resolve();
    document.head.appendChild(link);
  });
}

export function loadMaplibre(): Promise<MaplibreModule> {
  if (!loading) {
    const base = document.baseURI;
    loading = Promise.all([import('maplibre-gl'), loadCss(new URL('vendor/maplibre-gl.css', base).href)]).then(
      ([maplibre]) => {
        maplibre.setWorkerUrl(new URL('vendor/maplibre-gl-worker.mjs', base).href);
        return maplibre;
      },
    );
    // Si falla la red, permitir reintentar en el siguiente montaje.
    loading.catch(() => {
      loading = null;
    });
  }
  return loading;
}
