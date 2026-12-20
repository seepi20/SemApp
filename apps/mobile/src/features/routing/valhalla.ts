import { Platform } from 'react-native';
import { Throttle } from '../geocoding/nominatim';
import { isValidLngLat, type LngLat } from '../../lib/geo';
import {
  RoutingError,
  type ManeuverType,
  type Route,
  type RouteRequest,
  type RouteStep,
  type RoutingProvider,
} from './types';

/**
 * Valhalla (servidor público de FOSSGIS, valhalla1.openstreetmap.de): rutas
 * por calles reales sin clave y con CORS, para cuando no hay proxy de ORS.
 *
 * Normas de uso de FOSSGIS (fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen):
 * - Máximo 1 petición por segundo (aquí: cola con 1,1 s entre peticiones).
 * - Atribución de OpenStreetMap con enlace a "fixthemap" (en la vista previa).
 * - Sin webs de mucho tráfico ni descargas masivas. La URL no va fija:
 *   EXPO_PUBLIC_VALHALLA_URL la cambia (o "off" la apaga).
 */

export const VALHALLA_MIN_INTERVAL_MS = 1100;

/** Tipos de maniobra de Valhalla → maniobra propia. */
const VALHALLA_TYPES: Record<number, ManeuverType> = {
  1: 'depart',
  2: 'depart',
  3: 'depart',
  4: 'arrive',
  5: 'arrive',
  6: 'arrive',
  7: 'straight', // la calle cambia de nombre
  8: 'straight', // continúa
  9: 'slight-right',
  10: 'right',
  11: 'sharp-right',
  12: 'u-turn',
  13: 'u-turn',
  14: 'sharp-left',
  15: 'left',
  16: 'slight-left',
  17: 'straight', // rampa recta
  18: 'keep-right', // rampa a la derecha
  19: 'keep-left',
  20: 'keep-right', // salida a la derecha
  21: 'keep-left',
  22: 'straight', // mantente recto
  23: 'keep-right',
  24: 'keep-left',
  25: 'straight', // incorpórate
  26: 'roundabout',
  27: 'exit-roundabout',
  28: 'straight', // ferri
  29: 'straight',
  37: 'keep-right', // incorpórate por la derecha
  38: 'keep-left',
};

interface ValhallaManeuver {
  type?: number;
  instruction?: string;
  street_names?: string[];
  length?: number;
  time?: number;
  begin_shape_index?: number;
  roundabout_exit_count?: number;
}

interface ValhallaLeg {
  shape?: string;
  maneuvers?: ValhallaManeuver[];
}

/** Polilínea codificada de Valhalla (precisión 6) → [lon, lat]. */
export function decodePolyline6(encoded: string): LngLat[] {
  const out: LngLat[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const next = (): number => {
    let result = 0;
    let shift = 0;
    let b: number;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += next();
    lon += next();
    out.push([lon / 1e6, lat / 1e6]);
  }
  return out;
}

/** Quita el punto final de las instrucciones ("Gire a la derecha." → sin punto). */
const tidy = (s: string) => s.trim().replace(/\.$/, '');

/** Convierte la respuesta de Valhalla (/route, units=kilometers) a la ruta interna. */
export function parseValhalla(body: unknown): Route {
  const trip = (body as { trip?: { legs?: ValhallaLeg[]; summary?: { length?: number; time?: number } } } | null)
    ?.trip;
  const legs = trip?.legs;
  if (!Array.isArray(legs) || legs.length === 0) {
    throw new RoutingError('Valhalla: respuesta sin tramos', 'No se ha encontrado ruta.');
  }
  const geometry: LngLat[] = [];
  const steps: RouteStep[] = [];
  legs.forEach((leg, li) => {
    const pts = typeof leg.shape === 'string' ? decodePolyline6(leg.shape) : [];
    // Los tramos comparten el punto de unión: se salta el primero de cada tramo siguiente.
    const offset = li === 0 ? 0 : geometry.length - 1;
    const add = li === 0 ? pts : pts.slice(1);
    for (const p of add) if (isValidLngLat(p)) geometry.push(p);
    const isLast = li === legs.length - 1;
    for (const m of leg.maneuvers ?? []) {
      let type = VALHALLA_TYPES[m.type ?? 8] ?? 'straight';
      // Llegadas intermedias (paradas) no son el destino final.
      if (type === 'arrive' && !isLast) continue;
      if (type === 'depart' && li > 0) type = 'straight';
      steps.push({
        type,
        instruction: tidy(m.instruction ?? ''),
        name: m.street_names?.[0] ?? '',
        distance: (m.length ?? 0) * 1000,
        duration: m.time ?? 0,
        startIndex: offset + Math.max(0, m.begin_shape_index ?? 0),
        ...(type === 'roundabout' && m.roundabout_exit_count !== undefined
          ? { exit: m.roundabout_exit_count }
          : {}),
      });
    }
  });
  if (geometry.length < 2) {
    throw new RoutingError('Valhalla: geometría inválida', 'No se ha encontrado ruta.');
  }
  for (const s of steps) s.startIndex = Math.min(geometry.length - 1, s.startIndex);
  const summary = trip?.summary;
  return {
    geometry,
    distance: summary?.length !== undefined ? summary.length * 1000 : steps.reduce((a, s) => a + s.distance, 0),
    duration: summary?.time ?? steps.reduce((a, s) => a + s.duration, 0),
    steps,
    provider: 'valhalla',
  };
}

/** Petición a Valhalla: coche, instrucciones en español, kilómetros. */
export function valhallaRequest(req: RouteRequest): Record<string, unknown> {
  const origin: Record<string, unknown> = { lon: req.origin[0], lat: req.origin[1] };
  if (typeof req.heading === 'number' && Number.isFinite(req.heading)) {
    // Con rumbo no propone salir en sentido contrario al recalcular.
    origin.heading = Math.round(((req.heading % 360) + 360) % 360);
    origin.heading_tolerance = 60;
  }
  return {
    locations: [origin, { lon: req.destination[0], lat: req.destination[1] }],
    costing: 'auto',
    language: 'es-ES',
    units: 'kilometers',
    directions_type: 'instructions',
  };
}

/** Una sola cola para toda la app: así se respeta 1 petición/s aunque haya varias pantallas. */
const sharedThrottle = new Throttle(VALHALLA_MIN_INTERVAL_MS);

export class ValhallaRoutingProvider implements RoutingProvider {
  readonly id = 'valhalla';
  readonly demo = false;

  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = (...a) => fetch(...a),
    private readonly throttle: Throttle = sharedThrottle,
  ) {}

  async route(req: RouteRequest, signal?: AbortSignal): Promise<Route> {
    if (!isValidLngLat(req.origin) || !isValidLngLat(req.destination)) {
      throw new RoutingError('Valhalla: coordenadas inválidas', 'No se ha encontrado ruta.');
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    // En el navegador el User-Agent y el Referer los pone el propio navegador.
    if (Platform.OS !== 'web') headers['User-Agent'] = 'SemApp/1.0 (navegacion con semaforos)';
    let res: Response;
    try {
      res = await this.throttle.run(() => {
        if (signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
        return this.fetchImpl(`${this.baseUrl.replace(/\/+$/, '')}/route`, {
          method: 'POST',
          headers,
          body: JSON.stringify(valhallaRequest(req)),
          signal,
        });
      });
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e;
      throw new RoutingError(String(e), 'Sin conexión con el servidor de rutas.');
    }
    if (!res.ok) {
      const msg =
        res.status === 429
          ? 'Demasiadas peticiones de ruta. Prueba en un minuto.'
          : res.status === 400 || res.status === 404
            ? 'No se ha encontrado ruta hasta ese destino.'
            : 'El servidor de rutas no responde.';
      throw new RoutingError(`Valhalla HTTP ${res.status}`, msg, res.status);
    }
    return parseValhalla(await res.json());
  }
}
