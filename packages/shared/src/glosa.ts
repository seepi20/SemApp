import { applyAccuracyRules } from './accuracy';
import type { SignalApproachState } from './types';

/**
 * GLOSA (Green Light Optimal Speed Advisory, Fase 7): velocidad para llegar
 * al semáforo en verde.
 *
 * Reglas (no negociables):
 * - Solo con datos oficiales. Nunca con estimados ni simulados.
 * - Nunca por encima del límite de la vía; sin límite conocido, nada.
 * - Si no se llega en verde sin pasarse del límite, no se recomienda nada.
 * - Nunca se recomienda pasar en ámbar ni se supone cuánto dura un verde
 *   que aún no ha empezado.
 */

/** Distancias en las que tiene sentido recomendar (metros). */
export const GLOSA_MIN_DISTANCE_M = 40;
export const GLOSA_MAX_DISTANCE_M = 800;
/** Por debajo de esto no se recomienda: mejor parar que ir arrastrándose. */
export const GLOSA_MIN_KMH = 20;
/** Margen de seguridad sobre los tiempos de la fuente (s). */
export const GLOSA_MARGIN_S = 2;

export interface GlosaInput {
  state: SignalApproachState | null | undefined;
  serverNow: number;
  /** Metros que faltan hasta la línea de detención. */
  distanceM: number;
  /** Límite de la vía en km/h (null = desconocido → sin recomendación). */
  speedLimitKmh: number | null;
}

export interface GlosaAdvice {
  /** Rango de velocidades (km/h, múltiplos de 5) con las que se llega en verde. minKmh ≤ maxKmh ≤ límite. */
  minKmh: number;
  maxKmh: number;
  /** 'green' = llegar antes de que acabe el verde; 'red' = llegar cuando ya esté en verde. */
  phase: 'green' | 'red';
}

export type GlosaNoAdvice =
  | 'not_official'
  | 'unknown'
  | 'no_limit'
  | 'distance'
  | 'amber'
  | 'too_late'
  | 'too_slow';

export type GlosaResult = { ok: true; advice: GlosaAdvice } | { ok: false; reason: GlosaNoAdvice };

const no = (reason: GlosaNoAdvice): GlosaResult => ({ ok: false, reason });
// (el épsilon evita que 60,0000001 suba a 65 por redondeo de coma flotante)
const floor5 = (v: number) => Math.floor(v / 5 + 1e-9) * 5;
const ceil5 = (v: number) => Math.ceil(v / 5 - 1e-9) * 5;

export function glosa(input: GlosaInput): GlosaResult {
  const { serverNow, distanceM, speedLimitKmh } = input;
  if (!input.state || input.state.source !== 'official') return no('not_official');
  const s = applyAccuracyRules(input.state, serverNow);
  if (s.state === 'unknown' || s.minEndTime === null || s.maxEndTime === null) return no('unknown');
  if (speedLimitKmh === null || !Number.isFinite(speedLimitKmh) || speedLimitKmh <= 0) return no('no_limit');
  if (!Number.isFinite(distanceM) || distanceM < GLOSA_MIN_DISTANCE_M || distanceM > GLOSA_MAX_DISTANCE_M) return no('distance');
  if (s.state === 'amber') return no('amber');

  const limit = Math.floor(speedLimitKmh / 5) * 5; // sin épsilon: nunca por encima
  if (limit < GLOSA_MIN_KMH) return no('too_slow');

  if (s.state === 'green') {
    // Llegar antes del primer instante en que el verde puede acabar.
    const t = (s.minEndTime - serverNow) / 1000 - GLOSA_MARGIN_S;
    if (t <= 0) return no('too_late');
    const need = ceil5((distanceM / t) * 3.6);
    const min = Math.max(need, GLOSA_MIN_KMH);
    if (min > limit) return no('too_late');
    return { ok: true, advice: { minKmh: min, maxKmh: limit, phase: 'green' } };
  }

  // Rojo: llegar después del último instante en que puede ponerse verde.
  // No se sabe cuánto durará ese verde: solo se da una velocidad, la que
  // llega justo al principio.
  const t = (s.maxEndTime - serverNow) / 1000 + GLOSA_MARGIN_S;
  const v = Math.min(limit, floor5((distanceM / t) * 3.6));
  if (v < GLOSA_MIN_KMH) return no('too_slow');
  return { ok: true, advice: { minKmh: v, maxKmh: v, phase: 'red' } };
}
