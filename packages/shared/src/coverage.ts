/**
 * Mapa de cobertura (Fase 7): qué cruces tienen datos oficiales, cuáles
 * estimados (colaborativos) y cuáles ninguno. El simulador nunca cuenta como
 * cobertura.
 */

export type CoverageType = 'official' | 'estimate' | 'none';

export interface CoverageCrossing {
  id: string;
  lat: number;
  lon: number;
  type: CoverageType;
  /**
   * Solo en 'none': cuánto falta para la primera estimación (0-1), según los
   * pasos anónimos recogidos. Ausente si no se ha recogido nada.
   */
  progress?: number;
  /** Solo en 'none': varias personas lo marcaron como apagado o como inexistente. */
  issue?: 'off' | 'missing';
}

/** Reportes iguales necesarios para marcar un semáforo como apagado/inexistente. */
export const ISSUE_MIN_REPORTS = 2;
/** Ventana en la que cuentan esos reportes (un apagado es temporal). */
export const ISSUE_WINDOW_MS = 7 * 86_400_000;

export interface CoverageResponse {
  bbox: Bbox;
  crossings: CoverageCrossing[];
  counts: Record<CoverageType, number>;
  /** Había más cruces que el máximo: se devuelven solo los primeros. */
  truncated: boolean;
}

/** [oeste, sur, este, norte] en grados. */
export type Bbox = [number, number, number, number];

/** Lado máximo de la caja en grados (≈ 50 km): evita consultas de un país entero. */
export const COVERAGE_MAX_SPAN_DEG = 0.5;
export const COVERAGE_MAX_CROSSINGS = 2000;

/** "oeste,sur,este,norte" → Bbox, o null si no es válida o es demasiado grande. */
export function parseBbox(raw: unknown): Bbox | null {
  if (typeof raw !== 'string') return null;
  const parts = raw.split(',').map((p) => Number(p.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [w, s, e, n] = parts;
  if (w < -180 || e > 180 || s < -90 || n > 90 || w >= e || s >= n) return null;
  if (e - w > COVERAGE_MAX_SPAN_DEG || n - s > COVERAGE_MAX_SPAN_DEG) return null;
  return [w, s, e, n];
}

export const inBbox = (b: Bbox, lat: number, lon: number): boolean =>
  lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3];

export function countCoverage(list: readonly CoverageCrossing[]): Record<CoverageType, number> {
  const c: Record<CoverageType, number> = { official: 0, estimate: 0, none: 0 };
  for (const x of list) c[x.type]++;
  return c;
}
