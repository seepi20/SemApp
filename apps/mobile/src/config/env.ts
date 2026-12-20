/**
 * Configuración pública de la app. Solo variables EXPO_PUBLIC_* (van dentro
 * del bundle, así que nunca secretos). Valores por defecto sin clave.
 */
const read = (v: string | undefined, fallback: string): string =>
  v && v.trim().length > 0 ? v.trim() : fallback;

/** URL de la API de subida: la explícita o la del WebSocket pasada a http(s), sin /ws ni barra final. */
export function crowdUrl(explicit: string, wsUrl: string): string {
  const base = explicit || wsUrl.replace(/^ws(s?):\/\//, 'http$1://').replace(/\/ws\/?$/, '');
  if (!/^https?:\/\//.test(base)) return '';
  return base.replace(/\/+$/, '');
}

export const env = {
  /** Estilo de mapa de día (minimalista). OpenFreeMap no necesita clave. */
  mapStyleDay: read(
    process.env.EXPO_PUBLIC_MAP_STYLE_DAY,
    'https://tiles.openfreemap.org/styles/positron',
  ),
  /** Estilo de noche (Fase 7). */
  mapStyleNight: read(
    process.env.EXPO_PUBLIC_MAP_STYLE_NIGHT,
    'https://tiles.openfreemap.org/styles/dark',
  ),
  /**
   * Proxy de rutas de SemApp (guarda la clave de OpenRouteService). Vacío =
   * rutas de demostración. Es una URL pública, no un secreto.
   */
  routingProxyUrl: read(process.env.EXPO_PUBLIC_ROUTING_PROXY_URL, ''),
  /**
   * Valhalla sin clave (FOSSGIS, máx. 1 petición/s) para cuando no hay proxy
   * o no responde. "off" lo apaga.
   */
  valhallaUrl: (() => {
    const v = read(process.env.EXPO_PUBLIC_VALHALLA_URL, 'https://valhalla1.openstreetmap.de');
    return v.toLowerCase() === 'off' ? '' : v;
  })(),
  /** Búsqueda de lugares (Photon, sin clave). */
  photonUrl: read(process.env.EXPO_PUBLIC_PHOTON_URL, 'https://photon.komoot.io'),
  /** Geocodificación inversa (Nominatim, sin clave, máx. 1 petición/s). */
  nominatimUrl: read(process.env.EXPO_PUBLIC_NOMINATIM_URL, 'https://nominatim.openstreetmap.org'),
  /** Servidores de Overpass (semáforos y límites de OSM), por orden. */
  overpassUrls: read(
    process.env.EXPO_PUBLIC_OVERPASS_URLS,
    'https://overpass-api.de/api/interpreter,https://overpass.private.coffee/api/interpreter,https://overpass.kumi.systems/api/interpreter',
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  /**
   * WebSocket del backend de semáforos (Fase 4), p. ej. wss://api.ejemplo.es/ws.
   * Vacío = sin backend: todos los semáforos en gris "sin datos".
   */
  signalsWsUrl: read(process.env.EXPO_PUBLIC_SIGNALS_WS_URL, ''),
  /**
   * API HTTP del backend para subir datos anónimos (Fase 5), p. ej.
   * https://api.ejemplo.es. Vacío = se deduce del WebSocket (wss://x/ws → https://x).
   * Sin ninguno de los dos no se sube nada.
   */
  crowdApiUrl: crowdUrl(read(process.env.EXPO_PUBLIC_CROWD_API_URL, ''), read(process.env.EXPO_PUBLIC_SIGNALS_WS_URL, '')),
  /** Centro inicial antes del primer fix (Málaga, plaza de la Constitución). */
  initialCenter: [-4.4214, 36.7213] as [number, number],
} as const;
