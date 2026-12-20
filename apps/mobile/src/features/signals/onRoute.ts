import { angleDiff, bearing, projectOnRoute, type LngLat, type RouteLine } from '../../lib/geo';
import type { SignalNode, SpeedWay } from './overpass';

/** Un "semáforo" de la ruta: uno o varios nodos de OSM del mismo cruce. */
export interface RouteSignal {
  /** Id estable (el del primer nodo). */
  id: number;
  nodeIds: number[];
  /** Metros desde el inicio de la ruta hasta el primer nodo del grupo. */
  along: number;
  coord: LngLat;
}

export interface OnRouteOptions {
  /**
   * Distancia máxima a la ruta. Los semáforos de OSM están en los nodos de
   * la propia vía (0-3 m); los de la calzada contraria de una avenida suelen
   * quedar a 10-25 m y se descartan.
   */
  maxOffset?: number;
  /** Nodos a menos de esto por la ruta = mismo cruce. */
  mergeWithin?: number;
}

/** Semáforos que hay sobre la ruta, ordenados por distancia. */
export function signalsOnRoute(line: RouteLine, nodes: readonly SignalNode[], opts: OnRouteOptions = {}): RouteSignal[] {
  const maxOffset = opts.maxOffset ?? 8;
  const mergeWithin = opts.mergeWithin ?? 30;
  const hits: { node: SignalNode; along: number; coord: LngLat }[] = [];
  for (const node of nodes) {
    const pr = projectOnRoute(line, node.coord);
    if (pr.offset > maxOffset) continue;
    // Ni el punto de salida ni el destino exacto (se está parado ahí).
    if (pr.along < 1 || pr.along > line.length - 1) continue;
    hits.push({ node, along: pr.along, coord: node.coord });
  }
  hits.sort((a, b) => a.along - b.along);
  const out: RouteSignal[] = [];
  for (const h of hits) {
    const last = out[out.length - 1];
    if (last && h.along - last.along <= mergeWithin) {
      last.nodeIds.push(h.node.id);
      continue;
    }
    out.push({ id: h.node.id, nodeIds: [h.node.id], along: h.along, coord: h.coord });
  }
  return out;
}

export type Approach = 'ahead' | 'approaching' | 'at';

export interface UpcomingSignal {
  id: number;
  /** Metros por la ruta hasta el semáforo (puede ser algo negativo: encima). */
  distance: number;
  approach: Approach;
}

/** A partir de aquí el semáforo se marca como "acercándose". */
export const APPROACH_M = 150;
/** Margen en el que el semáforo se considera "encima" (y aún no pasado). */
export const AT_M = 15;

/**
 * Próximos semáforos por delante. Uno se da por pasado cuando se ha dejado
 * atrás más de AT_M metros (el GPS va con retraso y error).
 */
export function upcomingSignals(signals: readonly RouteSignal[], along: number, count = 3): UpcomingSignal[] {
  const out: UpcomingSignal[] = [];
  for (const s of signals) {
    const d = s.along - along;
    if (d < -AT_M) continue;
    out.push({ id: s.id, distance: d, approach: d <= AT_M ? 'at' : d <= APPROACH_M ? 'approaching' : 'ahead' });
    if (out.length >= count) break;
  }
  return out;
}

const RAD = Math.PI / 180;

/** Distancia (m) y rumbo del tramo de una vía más cercano a p. */
function nearestOnWay(geom: readonly LngLat[], p: LngLat): { dist: number; bearing: number } {
  const k = Math.cos(p[1] * RAD) * RAD * 6_371_008.8;
  const m = RAD * 6_371_008.8;
  let best = { dist: Infinity, bearing: 0 };
  for (let i = 0; i < geom.length - 1; i++) {
    const ax = (geom[i][0] - p[0]) * k;
    const ay = (geom[i][1] - p[1]) * m;
    const bx = (geom[i + 1][0] - p[0]) * k;
    const by = (geom[i + 1][1] - p[1]) * m;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best.dist) best = { dist: d, bearing: bearing(geom[i], geom[i + 1]) };
  }
  return best;
}

/**
 * Límite de velocidad de la vía por la que se circula: la vía con maxspeed
 * más cercana (≤ 15 m) cuyo sentido encaja con el rumbo de marcha.
 */
export function speedLimitAt(ways: readonly SpeedWay[], p: LngLat, heading: number | null): number | null {
  let best: { dist: number; limit: number } | null = null;
  for (const w of ways) {
    const n = nearestOnWay(w.geometry, p);
    if (n.dist > 15 || (best && n.dist >= best.dist)) continue;
    let limit: number | null;
    if (heading === null) {
      limit = w.forward ?? w.backward;
    } else {
      const diff = Math.abs(angleDiff(n.bearing, heading));
      if (diff <= 45) limit = w.forward;
      else if (diff >= 135 && !w.oneway) limit = w.backward;
      else limit = null; // vía que cruza, no la nuestra
    }
    if (limit !== null) best = { dist: n.dist, limit };
  }
  return best?.limit ?? null;
}
