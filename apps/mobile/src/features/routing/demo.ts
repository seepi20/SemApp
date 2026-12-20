import { angleDiff, bearing, haversine, type LngLat } from '../../lib/geo';
import { MALAGA_ALAMEDA } from './fixtures/malagaAlameda';
import type { ManeuverType, Route, RouteRequest, RouteStep, RoutingProvider } from './types';

const CARDINAL = ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste'];
const SPEED_MS = 30 / 3.6;

function turnFor(delta: number): { type: ManeuverType; text: string } {
  const a = Math.abs(delta);
  const right = delta > 0;
  if (a < 20) return { type: 'straight', text: 'Continúa recto' };
  if (a < 60) return right ? { type: 'slight-right', text: 'Gira ligeramente a la derecha' } : { type: 'slight-left', text: 'Gira ligeramente a la izquierda' };
  if (a < 140) return right ? { type: 'right', text: 'Gira a la derecha' } : { type: 'left', text: 'Gira a la izquierda' };
  if (a < 170) return right ? { type: 'sharp-right', text: 'Gira bruscamente a la derecha' } : { type: 'sharp-left', text: 'Gira bruscamente a la izquierda' };
  return { type: 'u-turn', text: 'Cambia de sentido' };
}

/**
 * Ruta inventada "en escalera" (este-oeste, norte-sur, este-oeste) para
 * probar la app sin proveedor real. No sigue calles: se avisa en pantalla.
 */
export function buildDemoRoute(origin: LngLat, dest: LngLat): Route {
  const midLon = (origin[0] + dest[0]) / 2;
  const raw: LngLat[] = [origin, [midLon, origin[1]], [midLon, dest[1]], dest];
  // Fuera tramos de menos de 1 m (destino justo al norte, al este…).
  const pts: LngLat[] = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    if (haversine(pts[pts.length - 1], raw[i]) >= 1) pts.push(raw[i]);
  }
  if (pts.length < 2) pts.push(dest);
  else pts[pts.length - 1] = dest;

  const steps: RouteStep[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const legBearing = bearing(pts[i], pts[i + 1]);
    const distance = haversine(pts[i], pts[i + 1]);
    let type: ManeuverType = 'depart';
    let instruction = `Dirígete al ${CARDINAL[Math.round(legBearing / 45) % 8]}`;
    if (i > 0) {
      const t = turnFor(angleDiff(bearing(pts[i - 1], pts[i]), legBearing));
      type = t.type;
      instruction = t.text;
    }
    steps.push({ type, instruction, name: '', distance, duration: distance / SPEED_MS, startIndex: i });
  }
  steps.push({
    type: 'arrive',
    instruction: 'Has llegado a tu destino',
    name: '',
    distance: 0,
    duration: 0,
    startIndex: pts.length - 1,
  });
  const distance = steps.reduce((a, s) => a + s.distance, 0);
  return { geometry: pts, distance, duration: distance / SPEED_MS, steps, provider: 'demo' };
}

/** Rutas reales grabadas (geometría de OSM) para probar sin proveedor. */
const RECORDED: { name: string; points: LngLat[] }[] = [
  { name: 'Alameda Principal', points: MALAGA_ALAMEDA },
];
const RECORDED_SNAP_M = 400;

/** Si origen y destino están cerca de una ruta grabada, se usa esa. */
export function recordedRoute(origin: LngLat, dest: LngLat): Route | null {
  for (const r of RECORDED) {
    const a = r.points[0];
    const b = r.points[r.points.length - 1];
    if (haversine(origin, a) > RECORDED_SNAP_M || haversine(dest, b) > RECORDED_SNAP_M) continue;
    const pts: LngLat[] = [...r.points];
    if (haversine(origin, a) > 3) pts.unshift(origin);
    const distance = pts.slice(1).reduce((acc, p, i) => acc + haversine(pts[i], p), 0);
    const steps: RouteStep[] = [
      { type: 'depart', instruction: `Sigue por ${r.name}`, name: r.name, distance, duration: distance / SPEED_MS, startIndex: 0 },
      { type: 'arrive', instruction: 'Has llegado a tu destino', name: '', distance: 0, duration: 0, startIndex: pts.length - 1 },
    ];
    return { geometry: pts, distance, duration: distance / SPEED_MS, steps, provider: 'grabada' };
  }
  return null;
}

export class DemoRoutingProvider implements RoutingProvider {
  readonly id = 'demo';
  readonly demo = true;

  async route(req: RouteRequest, signal?: AbortSignal): Promise<Route> {
    // Un pequeño retardo para ver los estados de carga como con un servicio real.
    await new Promise((r) => setTimeout(r, 250));
    if (signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    return recordedRoute(req.origin, req.destination) ?? buildDemoRoute(req.origin, req.destination);
  }
}

/** Punto de salida de la primera ruta grabada (para aparcar la simulación). */
export const RECORDED_START: LngLat = RECORDED[0].points[0];
