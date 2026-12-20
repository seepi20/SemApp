import { EARTH_RADIUS_M, haversine, type LngLat } from './geo';

const RAD = Math.PI / 180;

/**
 * Polilínea con las distancias acumuladas ya calculadas. Es la base para
 * medir "distancia a lo largo de la ruta" (hasta el próximo giro, hasta el
 * próximo semáforo en la Fase 3) en vez de en línea recta.
 */
export interface RouteLine {
  readonly points: readonly LngLat[];
  /** cum[i] = metros desde el inicio hasta points[i]. cum[0] = 0. */
  readonly cum: readonly number[];
  readonly length: number;
}

export function makeRouteLine(points: readonly LngLat[]): RouteLine {
  if (points.length < 2) throw new Error('Una ruta necesita al menos 2 puntos');
  const cum = new Array<number>(points.length);
  cum[0] = 0;
  for (let i = 1; i < points.length; i++) cum[i] = cum[i - 1] + haversine(points[i - 1], points[i]);
  return { points, cum, length: cum[points.length - 1] };
}

export interface Projection {
  /** Índice del tramo: entre points[segment] y points[segment + 1]. */
  segment: number;
  /** Posición dentro del tramo, 0..1. */
  t: number;
  /** Metros desde el inicio de la ruta hasta el punto proyectado. */
  along: number;
  /** Distancia en metros del punto a la ruta (siempre ≥ 0). */
  offset: number;
  /** El punto proyectado sobre la ruta. */
  point: LngLat;
}

/**
 * Proyecta p sobre un tramo usando un plano local centrado en p
 * (equirectangular): error despreciable en tramos de calle (< unos km).
 */
function projectOnSegment(a: LngLat, b: LngLat, p: LngLat): { t: number; offset: number } {
  const k = Math.cos(p[1] * RAD) * RAD * EARTH_RADIUS_M;
  const m = RAD * EARTH_RADIUS_M;
  const ax = (a[0] - p[0]) * k;
  const ay = (a[1] - p[1]) * m;
  const bx = (b[0] - p[0]) * k;
  const by = (b[1] - p[1]) * m;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : -(ax * dx + ay * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx;
  const y = ay + t * dy;
  return { t, offset: Math.sqrt(x * x + y * y) };
}

export interface ProjectOptions {
  /**
   * Tramo desde el que buscar (el de la proyección anterior). Con él solo se
   * mira una ventana alrededor: más rápido y evita saltar a otra parte de la
   * ruta que pase cerca (rotondas, ida y vuelta por la misma calle).
   */
  hint?: number;
  /** Tramos hacia atrás que se miran desde `hint`. Por defecto 2. */
  back?: number;
  /** Metros de ruta hacia delante que se miran desde `hint`. Por defecto 1500. */
  aheadMeters?: number;
}

/** Proyecta un punto sobre la ruta: el punto de la ruta más cercano. */
export function projectOnRoute(line: RouteLine, p: LngLat, opts: ProjectOptions = {}): Projection {
  const n = line.points.length;
  let from = 0;
  let to = n - 2;
  if (opts.hint !== undefined) {
    const h = Math.max(0, Math.min(n - 2, opts.hint));
    from = Math.max(0, h - (opts.back ?? 2));
    const limit = line.cum[h] + (opts.aheadMeters ?? 1500);
    to = h;
    while (to < n - 2 && line.cum[to + 1] < limit) to++;
  }
  let best = { segment: from, t: 0, offset: Infinity };
  for (let i = from; i <= to; i++) {
    const r = projectOnSegment(line.points[i], line.points[i + 1], p);
    // "<" estricto: ante empate gana el tramo anterior (no se adelanta).
    if (r.offset < best.offset) best = { segment: i, t: r.t, offset: r.offset };
  }
  const a = line.points[best.segment];
  const b = line.points[best.segment + 1];
  const segLen = line.cum[best.segment + 1] - line.cum[best.segment];
  return {
    segment: best.segment,
    t: best.t,
    offset: best.offset,
    along: line.cum[best.segment] + best.t * segLen,
    point: [a[0] + (b[0] - a[0]) * best.t, a[1] + (b[1] - a[1]) * best.t],
  };
}

/** Punto de la ruta a `distance` metros del inicio (se recorta a [0, length]). */
export function pointAtDistance(line: RouteLine, distance: number): { point: LngLat; segment: number } {
  const d = Math.max(0, Math.min(line.length, distance));
  // Búsqueda binaria del tramo.
  let lo = 0;
  let hi = line.points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (line.cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const segLen = line.cum[hi] - line.cum[lo];
  const t = segLen === 0 ? 0 : (d - line.cum[lo]) / segLen;
  const a = line.points[lo];
  const b = line.points[hi];
  return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], segment: lo };
}

/**
 * Distancia a lo largo de la ruta entre dos puntos (proyectados sobre ella).
 * Positiva si `to` está por delante de `from`, negativa si ya ha quedado atrás.
 */
export function distanceAlongRoute(line: RouteLine, from: LngLat, to: LngLat): number {
  return projectOnRoute(line, to).along - projectOnRoute(line, from).along;
}

/** Trozo de la ruta entre dos distancias (para pintar lo que queda por recorrer). */
export function sliceRoute(line: RouteLine, fromDist: number, toDist: number = line.length): LngLat[] {
  const start = pointAtDistance(line, fromDist);
  const end = pointAtDistance(line, toDist);
  const out: LngLat[] = [start.point];
  for (let i = start.segment + 1; i <= end.segment; i++) out.push(line.points[i]);
  out.push(end.point);
  return out;
}
