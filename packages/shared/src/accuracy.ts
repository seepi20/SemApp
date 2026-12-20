import { MIN_ESTIMATE_CONFIDENCE, OFFICIAL_MAX_AGE_MS } from './constants';
import type { SignalApproachState } from './types';

/** El mismo semáforo, pero sin color ni tiempos: lo que se muestra cuando no se sabe. */
export function toUnknown(s: SignalApproachState): SignalApproachState {
  return { ...s, state: 'unknown', minEndTime: null, maxEndTime: null, likelyEndTime: null };
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/**
 * Motivo por el que un dato NO se puede mostrar, o null si se puede.
 * Reglas de exactitud (obligatorias):
 * - Oficial (y simulado) sin confirmar durante más de 3 s → unknown.
 * - Estimación (y simulado) con confianza < 0,6 → unknown.
 * - Tiempos incoherentes o ya vencidos (pasó maxEndTime sin dato nuevo) → unknown:
 *   no se adivina el color siguiente.
 */
export function unknownReason(s: SignalApproachState, serverNow: number): string | null {
  if (s.state === 'unknown') return 'unknown';
  if (s.state !== 'green' && s.state !== 'amber' && s.state !== 'red') return 'bad_state';
  if (!finite(s.lastUpdate)) return 'no_update_time';
  const age = serverNow - s.lastUpdate;
  if ((s.source === 'official' || s.source === 'mock') && age > OFFICIAL_MAX_AGE_MS) return 'stale';
  if ((s.source === 'estimate' || s.source === 'mock') && !(s.confidence >= MIN_ESTIMATE_CONFIDENCE)) return 'low_confidence';
  if (!finite(s.minEndTime) || !finite(s.maxEndTime) || !finite(s.likelyEndTime)) return 'no_times';
  if (s.minEndTime > s.maxEndTime || s.likelyEndTime < s.minEndTime || s.likelyEndTime > s.maxEndTime) return 'inconsistent';
  if (serverNow > s.maxEndTime) return 'expired';
  return null;
}

/** Aplica las reglas: o el dato tal cual, o el mismo semáforo en 'unknown'. Nunca inventa un color. */
export function applyAccuracyRules(s: SignalApproachState, serverNow: number): SignalApproachState {
  return unknownReason(s, serverNow) === null ? s : toUnknown(s);
}
