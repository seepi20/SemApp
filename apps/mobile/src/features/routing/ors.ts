import { isValidLngLat, type LngLat } from '../../lib/geo';
import {
  RoutingError,
  type ManeuverType,
  type Route,
  type RouteRequest,
  type RouteStep,
  type RoutingProvider,
} from './types';

/** Tipos de instrucción de OpenRouteService → maniobra propia. */
const ORS_TYPES: Record<number, ManeuverType> = {
  0: 'left',
  1: 'right',
  2: 'sharp-left',
  3: 'sharp-right',
  4: 'slight-left',
  5: 'slight-right',
  6: 'straight',
  7: 'roundabout',
  8: 'exit-roundabout',
  9: 'u-turn',
  10: 'arrive',
  11: 'depart',
  12: 'keep-left',
  13: 'keep-right',
};

interface OrsStep {
  distance?: number;
  duration?: number;
  type?: number;
  instruction?: string;
  name?: string;
  way_points?: [number, number];
  exit_number?: number;
}

/** Convierte la respuesta GeoJSON de ORS (/v2/directions/driving-car/geojson). */
export function parseOrsGeoJson(body: unknown): Route {
  const feature = (body as { features?: unknown[] } | null)?.features?.[0] as
    | {
        geometry?: { coordinates?: unknown[] };
        properties?: {
          summary?: { distance?: number; duration?: number };
          segments?: { steps?: OrsStep[] }[];
        };
      }
    | undefined;
  const coords = feature?.geometry?.coordinates;
  if (!feature || !Array.isArray(coords) || coords.length < 2) {
    throw new RoutingError('ORS: respuesta sin geometría', 'No se ha encontrado ruta.');
  }
  const geometry: LngLat[] = [];
  for (const c of coords) {
    if (isValidLngLat(c)) geometry.push([c[0], c[1]]);
  }
  if (geometry.length < 2) {
    throw new RoutingError('ORS: geometría inválida', 'No se ha encontrado ruta.');
  }
  const steps: RouteStep[] = [];
  for (const seg of feature.properties?.segments ?? []) {
    for (const s of seg.steps ?? []) {
      const startIndex = Math.min(geometry.length - 1, Math.max(0, s.way_points?.[0] ?? 0));
      steps.push({
        type: ORS_TYPES[s.type ?? 6] ?? 'straight',
        instruction: s.instruction ?? '',
        name: s.name && s.name !== '-' ? s.name : '',
        distance: s.distance ?? 0,
        duration: s.duration ?? 0,
        startIndex,
        ...(s.exit_number !== undefined ? { exit: s.exit_number } : {}),
      });
    }
  }
  const summary = feature.properties?.summary;
  return {
    geometry,
    distance: summary?.distance ?? steps.reduce((a, s) => a + s.distance, 0),
    duration: summary?.duration ?? steps.reduce((a, s) => a + s.duration, 0),
    steps,
    provider: 'openrouteservice',
  };
}

/**
 * Rutas de OpenRouteService (perfil driving-car, instrucciones en español)
 * a través del proxy de SemApp: la clave de ORS vive en el proxy, nunca en
 * la app. El proxy acepta solo { coordinates } y añade el resto.
 */
export class OrsRoutingProvider implements RoutingProvider {
  readonly id = 'openrouteservice';
  readonly demo = false;

  constructor(
    private readonly proxyUrl: string,
    private readonly fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {}

  async route(req: RouteRequest, signal?: AbortSignal): Promise<Route> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.proxyUrl.replace(/\/+$/, '')}/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ coordinates: [req.origin, req.destination] }),
        signal,
      });
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e;
      throw new RoutingError(String(e), 'Sin conexión con el servidor de rutas.');
    }
    if (!res.ok) {
      const msg =
        res.status === 429
          ? 'Demasiadas peticiones de ruta. Prueba en un minuto.'
          : res.status === 404 || res.status === 400
            ? 'No se ha encontrado ruta hasta ese destino.'
            : 'El servidor de rutas no responde.';
      throw new RoutingError(`ORS proxy HTTP ${res.status}`, msg, res.status);
    }
    return parseOrsGeoJson(await res.json());
  }
}
