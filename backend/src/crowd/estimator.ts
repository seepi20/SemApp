import { MIN_ESTIMATE_CONFIDENCE } from '@semapp/shared';
import type { ProviderReading } from '../providers/types';
import { slotOf } from './time';
import type { CrowdEvent } from './types';

/**
 * Estimador de ciclos a partir de eventos colaborativos.
 *
 * Supuesto: en una franja (día de la semana × hora) el cruce funciona con un
 * plan de tiempos fijo, y el plan arranca igual cada día. Entonces, medido
 * desde el inicio de la hora local, el verde empieza siempre en la misma fase:
 *
 *   r = t − inicioDeLaHora,   fase = r mod C
 *
 * 1. Ciclo C: el que hace que los arranques (green_onset) caigan todos en la
 *    misma fase (periodograma: máxima longitud media del vector de fases).
 *    C/2, C/3… también los alinean, así que se prefiere el múltiplo más largo
 *    que siga alineándolos.
 * 2. Desfase: la fase media de los arranques (inicio del verde).
 * 3. Reparto (verde): la frontera entre pasos sin parar (verde) y paradas (rojo),
 *    medidos desde el inicio del verde, que menos casos deja mal.
 * 4. Confianza: nº de muestras recientes × dispersión de fases × aciertos del reparto.
 *
 * Si el cruce no es de tiempos fijos (actuado por demanda, plan distinto cada
 * día), las fases salen dispersas, la confianza baja de 0,6 y el estado es
 * 'unknown': nunca se inventa un color.
 */

export const MIN_CYCLE_S = 30;
export const MAX_CYCLE_S = 180;
/** Menos arranques que esto en la franja: no hay modelo. */
export const MIN_ONSETS = 5;
/** Hacen falta paradas (rojo) para saber cuándo acaba el verde. */
export const MIN_RED_SAMPLES = 2;
/** Arranques "recientes" a partir de este nº (ponderado) dan el máximo por muestras. */
export const FULL_SAMPLES = 12;
/** Ventana de eventos que se usa (los datos en bruto duran 30 días). */
export const LOOKBACK_MS = 28 * 86_400_000;
/** Peso de un evento: la mitad cada 14 días. */
export const HALF_LIFE_MS = 14 * 86_400_000;

export interface CycleModel {
  cycleS: number;
  /** Fase (s, 0..C) del inicio del verde, medida desde el inicio de la hora local. */
  greenStartS: number;
  /** Duración del verde (incluye el ámbar: lo que se puede pasar). */
  greenS: number;
  /** Desviación típica de las fases de arranque, en segundos. */
  sigmaS: number;
  /** Hueco entre el último paso en verde y la primera parada (incertidumbre del reparto). */
  splitGapS: number;
  samples: { onsets: number; greens: number; reds: number; effective: number };
  confidence: number;
}

const TAU = 2 * Math.PI;
const mod = (a: number, n: number) => ((a % n) + n) % n;

interface Weighted {
  r: number;
  w: number;
}

function resultant(xs: readonly Weighted[], cycleS: number): { R: number; phase: number } {
  let c = 0;
  let s = 0;
  let wsum = 0;
  for (const x of xs) {
    const a = (TAU * x.r) / cycleS;
    c += x.w * Math.cos(a);
    s += x.w * Math.sin(a);
    wsum += x.w;
  }
  if (wsum === 0) return { R: 0, phase: 0 };
  const R = Math.hypot(c, s) / wsum;
  return { R, phase: mod((Math.atan2(s, c) / TAU) * cycleS, cycleS) };
}

function bestCycle(onsets: readonly Weighted[]): number {
  let best = MIN_CYCLE_S;
  let bestR = -1;
  const score = new Map<number, number>();
  for (let c10 = MIN_CYCLE_S * 10; c10 <= MAX_CYCLE_S * 10; c10++) {
    const R = resultant(onsets, c10 / 10).R;
    score.set(c10, R);
    if (R > bestR) {
      bestR = R;
      best = c10 / 10;
    }
  }
  // Los divisores del ciclo real también alinean: probar 2×, 3×, 4×.
  let chosen = best;
  for (const m of [4, 3, 2]) {
    const c = Math.round(best * m * 10) / 10;
    if (c > MAX_CYCLE_S) continue;
    // Búsqueda fina alrededor del múltiplo.
    let localBest = 0;
    let localC = c;
    for (let d = -10; d <= 10; d++) {
      const cc = c + d / 10;
      if (cc < MIN_CYCLE_S || cc > MAX_CYCLE_S) continue;
      const R = resultant(onsets, cc).R;
      if (R > localBest) {
        localBest = R;
        localC = cc;
      }
    }
    if (localBest >= 0.9 * bestR) {
      chosen = localC;
      break;
    }
  }
  // Refinado a 0,01 s.
  let refined = chosen;
  let refinedR = resultant(onsets, chosen).R;
  for (let d = -10; d <= 10; d++) {
    const cc = chosen + d / 100;
    const R = resultant(onsets, cc).R;
    if (R > refinedR) {
      refinedR = R;
      refined = cc;
    }
  }
  return Math.round(refined * 100) / 100;
}

/**
 * Modelo de una aproximación en una franja. `events` ya filtrados a esa franja.
 * Devuelve null si no hay bastantes datos para siquiera intentarlo.
 */
export function estimateCycle(events: readonly CrowdEvent[], now: number, tz: string): CycleModel | null {
  const weight = (t: number) => 0.5 ** (Math.max(0, now - t) / HALF_LIFE_MS);
  const rel = (e: CrowdEvent): Weighted => ({ r: (e.t - slotOf(e.t, tz).start) / 1000, w: weight(e.t) });
  const onsets = events.filter((e) => e.kind === 'green_onset').map(rel);
  const greens = events.filter((e) => e.kind === 'green_seen').map(rel);
  const reds = events.filter((e) => e.kind === 'red_seen').map(rel);
  if (onsets.length < MIN_ONSETS || reds.length < MIN_RED_SAMPLES) return null;

  const cycleS = bestCycle(onsets);
  const { R, phase: greenStartS } = resultant(onsets, cycleS);
  const sigmaS = R >= 1 ? 0 : R <= 0 ? cycleS : (cycleS / TAU) * Math.sqrt(-2 * Math.log(R));

  // Reparto: fases desde el inicio del verde. Un paso "verde" justo antes del
  // arranque (por el ruido) cuenta como fase ~0, no ~C.
  const tol = Math.min(cycleS / 4, 2 * sigmaS + 1);
  const toPhase = (x: Weighted) => mod(x.r - greenStartS, cycleS);
  const gp = greens.map((x) => {
    const p = toPhase(x);
    return p > cycleS - tol ? 0 : p;
  });
  const rp = reds.map(toPhase);
  // Candidatos de frontera: cada fase observada (y los extremos).
  const cands = [...gp, ...rp, 0, cycleS].sort((a, b) => a - b);
  let bestErr = Infinity;
  let lo = 0;
  let hi = cycleS;
  for (const g of cands) {
    const err = gp.filter((p) => p > g).length + rp.filter((p) => p < g).length;
    if (err < bestErr) {
      bestErr = err;
      lo = g;
      hi = g;
    } else if (err === bestErr) {
      hi = g;
    }
  }
  // La frontera está entre el último verde (lo) y la primera parada (hi).
  const lastGreen = Math.max(0, ...gp.filter((p) => p <= hi));
  const firstRed = Math.min(cycleS, ...rp.filter((p) => p >= lo));
  const greenS = (Math.max(lastGreen, lo) + Math.min(firstRed, hi)) / 2;
  const splitGapS = Math.max(0, Math.min(firstRed, hi) - Math.max(lastGreen, lo));
  if (greenS <= 2 || greenS >= cycleS - 2) return null;

  const effective = onsets.reduce((a, x) => a + x.w, 0);
  const total = gp.length + rp.length;
  const errRate = total ? bestErr / total : 1;
  const sampleF = Math.sqrt(Math.min(1, effective / FULL_SAMPLES));
  const dispF = Math.exp(-0.5 * (sigmaS / 4) ** 2);
  const splitF = Math.max(0, 1 - 2 * errRate) * Math.exp(-splitGapS / 30);
  const confidence = Math.round(sampleF * dispF * splitF * 1000) / 1000;

  return {
    cycleS,
    greenStartS: Math.round(greenStartS * 100) / 100,
    greenS: Math.round(greenS * 100) / 100,
    sigmaS: Math.round(sigmaS * 100) / 100,
    splitGapS: Math.round(splitGapS * 100) / 100,
    samples: { onsets: onsets.length, greens: greens.length, reds: reds.length, effective: Math.round(effective * 100) / 100 },
    confidence,
  };
}

/**
 * Estado previsto ahora. null (= unknown) si la confianza no llega o si estamos
 * tan cerca de un cambio que no se sabe de qué lado cae: no se adivina.
 */
export function predictAt(model: CycleModel, now: number, tz: string): ProviderReading | null {
  if (!(model.confidence >= MIN_ESTIMATE_CONFIDENCE)) return null;
  const C = model.cycleS;
  const p = mod((now - slotOf(now, tz).start) / 1000 - model.greenStartS, C);
  const onsetMargin = Math.max(1.5, 2 * model.sigmaS);
  const endMargin = Math.max(1.5, 2 * model.sigmaS + model.splitGapS / 2);
  const green = p < model.greenS;
  const toEnd = green ? model.greenS - p : C - p;
  const sinceStart = green ? p : p - model.greenS;
  const marginEnd = green ? endMargin : onsetMargin;
  const marginStart = green ? onsetMargin : endMargin;
  if (toEnd <= marginEnd || sinceStart <= marginStart) return null;
  const likely = now + toEnd * 1000;
  return {
    state: green ? 'green' : 'red',
    likelyEndTime: Math.round(likely),
    minEndTime: Math.round(likely - marginEnd * 1000),
    maxEndTime: Math.round(likely + marginEnd * 1000),
    confidence: model.confidence,
    lastUpdate: now,
  };
}
