import { distanceMeters, normalizeHeading, type CrowdSignalRef, type TracePoint } from '@semapp/shared';
import type { CrowdEventKind } from './types';

/** A menos de esto del nodo de OSM se considera que el coche cruza el semáforo. */
export const CROSS_RADIUS_M = 25;
/** Se buscan paradas en los últimos metros antes del semáforo (cola incluida). */
export const STOP_ZONE_M = 80;
/** Parado: por debajo de esta velocidad. */
export const STOP_SPEED = 1.0;
/** Una parada cuenta si dura al menos esto… */
export const MIN_STOP_MS = 2000;
/** …y no más de esto (más es aparcar, carga y descarga…). */
export const MAX_STOP_MS = 180_000;
/** Pasa sin parar: la velocidad nunca baja de esto en la zona. */
export const PASS_SPEED = 3.0;
/** Tiempo de reacción del primer coche al ver el verde. */
export const REACTION_MS = 1000;
/** Velocidad a la que la onda de arranque recorre la cola hacia atrás. */
export const START_WAVE_MS = 6.0;
/** Tras arrancar tiene que llegar al semáforo en menos de esto (si no, no era este semáforo). */
export const MAX_START_TO_CROSS_MS = 30_000;

const RAD = Math.PI / 180;

export function bearingDeg(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const y = Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD);
  const x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD);
  return normalizeHeading(Math.atan2(y, x) / RAD);
}

export interface DetectedPass {
  signalId: string;
  lat: number;
  lon: number;
  /** Rumbo de llegada (los últimos ~40 m antes del cruce). */
  approachHeading: number;
  /** Momento del cruce (punto más cercano al semáforo). */
  tCross: number;
  observed: 'stopped' | 'passed' | 'unclear';
  events: { kind: CrowdEventKind; t: number }[];
}

/** Velocidad de cada punto: la del GPS si la hay; si no, la calculada con el anterior. */
export function speedsOf(points: readonly TracePoint[]): number[] {
  return points.map((p, i) => {
    if (p.speed !== null && Number.isFinite(p.speed)) return p.speed;
    const j = i > 0 ? i - 1 : i + 1;
    const q = points[j];
    if (!q) return 0;
    const dt = Math.abs(p.t - q.t) / 1000;
    return dt > 0 ? distanceMeters(p, q) / dt : 0;
  });
}

/**
 * Busca, en una traza (hora del servidor, ordenada), cada paso por los
 * semáforos dados y deduce:
 * - si paró antes de la línea: red_seen al parar y green_onset al arrancar
 *   (corregido: el coche n.º k de la cola arranca más tarde que el primero);
 * - si pasó sin parar: green_seen al cruzar;
 * - si fue despacio sin llegar a parar: nada (no se sabe).
 */
export function detectPasses(points: readonly TracePoint[], signals: readonly CrowdSignalRef[]): DetectedPass[] {
  const n = points.length;
  if (n < 3 || signals.length === 0) return [];
  const speed = speedsOf(points);
  // Distancia recorrida: con el coche parado no suma (el GPS tiembla unos metros).
  const cum = new Array<number>(n);
  cum[0] = 0;
  for (let i = 1; i < n; i++) {
    const still = speed[i] < STOP_SPEED && speed[i - 1] < STOP_SPEED;
    cum[i] = cum[i - 1] + (still ? 0 : distanceMeters(points[i - 1], points[i]));
  }
  const out: DetectedPass[] = [];

  for (const sig of signals) {
    // Tramos seguidos dentro del radio: cada uno es un paso (puede haber varios).
    let i = 0;
    while (i < n) {
      if (distanceMeters(points[i], sig) > CROSS_RADIUS_M) {
        i++;
        continue;
      }
      // El cruce es el punto más cercano EN MARCHA: parado en la línea, con el
      // ruido del GPS, un punto de la espera puede quedar más cerca del nodo.
      let best = -1;
      let bestStill = i;
      let j = i;
      while (j < n && distanceMeters(points[j], sig) <= CROSS_RADIUS_M) {
        const d = distanceMeters(points[j], sig);
        if (speed[j] >= STOP_SPEED) {
          if (best < 0 || d < distanceMeters(points[best], sig)) best = j;
        } else if (d < distanceMeters(points[bestStill], sig)) bestStill = j;
        j++;
      }
      if (best < 0) best = bestStill;
      i = j;
      // Hacen falta puntos antes (para la zona de parada) y después (que lo cruzó).
      if (best === 0 || best >= n - 1) continue;
      if (cum[best] < 40) continue;
      const pass = analysePass(points, cum, speed, best, sig);
      if (pass) out.push(pass);
    }
  }
  return out.sort((a, b) => a.tCross - b.tCross);
}

function analysePass(
  points: readonly TracePoint[],
  cum: readonly number[],
  speed: readonly number[],
  cross: number,
  sig: CrowdSignalRef,
): DetectedPass | null {
  // Rumbo de llegada: del centro de los puntos a 45-90 m antes al de los
  // últimos 25 m (promediar quita el ruido del GPS). Sin puntos tan atrás,
  // desde ~40 m antes hasta el cruce.
  const mean = (lo: number, hi: number) => {
    let lat = 0;
    let lon = 0;
    let c = 0;
    for (let i = cross; i >= 0 && cum[cross] - cum[i] <= hi; i--) {
      if (cum[cross] - cum[i] < lo) continue;
      lat += points[i].lat;
      lon += points[i].lon;
      c++;
    }
    return c ? { lat: lat / c, lon: lon / c } : null;
  };
  const far = mean(45, 90);
  const near = mean(0, 25);
  let k = cross;
  while (k > 0 && cum[cross] - cum[k] < 40) k--;
  const approachHeading = far && near ? bearingDeg(far, near) : bearingDeg(points[k], points[cross]);

  // Zona de parada: los STOP_ZONE_M anteriores al cruce.
  let z = cross;
  while (z > 0 && cum[cross] - cum[z - 1] <= STOP_ZONE_M) z--;

  // Paradas (tramos con velocidad < STOP_SPEED) dentro de la zona.
  const stops: { a: number; b: number }[] = [];
  let s = -1;
  for (let i = z; i <= cross; i++) {
    const slow = speed[i] < STOP_SPEED;
    if (slow && s < 0) s = i;
    if ((!slow || i === cross) && s >= 0) {
      const e = slow ? i : i - 1;
      const dur = points[e].t - points[s].t;
      if (dur >= MIN_STOP_MS) stops.push({ a: s, b: e });
      s = -1;
    }
  }

  const base = { signalId: sig.id, lat: sig.lat, lon: sig.lon, approachHeading, tCross: points[cross].t };

  if (stops.length > 0) {
    const first = stops[0];
    const last = stops[stops.length - 1];
    const total = points[last.b].t - points[first.a].t;
    if (total > MAX_STOP_MS) return { ...base, observed: 'unclear', events: [] };
    // El rojo se "vio" cuando empezó a frenar, no al quedarse parado (eso es
    // unos segundos después). Se busca hacia atrás el último punto todavía a
    // ≥ 80 % de la velocidad que llevaba en la zona.
    let vRef = 0;
    for (let i = z; i <= first.a; i++) vRef = Math.max(vRef, speed[i]);
    let b = first.a;
    while (b > z && speed[b - 1] < 0.8 * vRef) b--;
    const tBrake = points[b > z ? b - 1 : z].t;
    const events: DetectedPass['events'] = [{ kind: 'red_seen', t: tBrake }];
    // Arranque: primer punto que vuelve a moverse tras la última parada.
    const startIdx = Math.min(last.b + 1, cross);
    const tStart = points[last.b].t + (points[startIdx].t - points[last.b].t) / 2;
    const dToLine = Math.max(0, cum[cross] - cum[last.b]);
    if (points[cross].t - tStart <= MAX_START_TO_CROSS_MS && last.b < cross) {
      events.push({ kind: 'green_onset', t: Math.round(tStart - REACTION_MS - (dToLine / START_WAVE_MS) * 1000) });
    }
    return { ...base, observed: 'stopped', events };
  }

  let minSpeed = Infinity;
  for (let i = z; i <= cross; i++) minSpeed = Math.min(minSpeed, speed[i]);
  if (minSpeed >= PASS_SPEED) return { ...base, observed: 'passed', events: [{ kind: 'green_seen', t: points[cross].t }] };
  return { ...base, observed: 'unclear', events: [] };
}
