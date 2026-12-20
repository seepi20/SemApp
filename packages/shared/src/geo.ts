import { APPROACH_TOLERANCE_DEG } from './constants';

const RAD = Math.PI / 180;

/** Distancia en metros entre dos puntos (lat, lon). */
export function distanceMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function normalizeHeading(h: number): number {
  return ((h % 360) + 360) % 360;
}

/** Diferencia absoluta entre dos rumbos, 0-180. */
export function headingDiff(a: number, b: number): number {
  const d = Math.abs(normalizeHeading(a) - normalizeHeading(b));
  return d > 180 ? 360 - d : d;
}

/**
 * Asocia el rumbo de llegada del usuario a una aproximación ya conocida del
 * semáforo (la más cercana dentro de la tolerancia). Devuelve su índice, o -1
 * si es una aproximación nueva. Llegar por el norte y por el sur son
 * aproximaciones distintas aunque compartan eje.
 */
export function matchApproach(known: readonly number[], heading: number, tolerance = APPROACH_TOLERANCE_DEG): number {
  let best = -1;
  let bestDiff = Infinity;
  known.forEach((k, i) => {
    const d = headingDiff(k, heading);
    if (d <= tolerance && d < bestDiff) {
      best = i;
      bestDiff = d;
    }
  });
  return best;
}

export function approachIdOf(signalId: string, heading: number): string {
  return `${signalId}@${Math.round(normalizeHeading(heading)) % 360}`;
}
