import { MAX_SIGNALS_PER_SUBSCRIPTION, WINDOW_AHEAD_M, type SubscribeSignal } from '@semapp/shared';
import { bearing, pointAtDistance, type RouteLine } from '../../lib/geo';
import type { RouteSignal } from './onRoute';

/** Se mantiene suscrito un semáforo hasta que queda claramente atrás. */
const BEHIND_M = 15;

/**
 * Rumbo con el que el coche LLEGA al semáforo siguiendo la ruta: el de los
 * últimos metros antes de él. Así se asocia a la aproximación correcta.
 */
export function approachHeadingAt(line: RouteLine, along: number): number {
  const a = pointAtDistance(line, Math.max(0, along - 20)).point;
  const b = pointAtDistance(line, Math.min(line.length, Math.max(along, 1))).point;
  if (a[0] === b[0] && a[1] === b[1]) {
    return bearing(line.points[0], line.points[1]);
  }
  return bearing(a, b);
}

/**
 * Ventana a suscribir: solo los semáforos de los próximos 2,5 km por la ruta
 * (como mucho 40), cada uno con su rumbo de llegada.
 */
export function signalWindow(signals: readonly RouteSignal[], line: RouteLine, along: number): SubscribeSignal[] {
  const out: SubscribeSignal[] = [];
  for (const s of signals) {
    if (s.along < along - BEHIND_M) continue;
    if (s.along > along + WINDOW_AHEAD_M) break; // vienen ordenados
    out.push({ id: String(s.id), lon: s.coord[0], lat: s.coord[1], approachHeading: Math.round(approachHeadingAt(line, s.along)) });
    if (out.length >= MAX_SIGNALS_PER_SUBSCRIPTION) break;
  }
  return out;
}
