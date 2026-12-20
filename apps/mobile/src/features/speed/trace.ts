import type { KalmanOptions } from './kalman';
import { SpeedEngine, type SpeedReading } from './speedEngine';

/**
 * Formato de traza grabada. Es el mismo que exporta la app desde Ajustes
 * ("Grabar traza"), así las trazas reales se pueden usar directamente en
 * los tests (test/fixtures/traces/*.json).
 */
export interface Trace {
  meta: { name: string; recordedAt?: string; device?: string; synthetic?: boolean };
  gps: { t: number; speed: number | null; accuracy: number | null }[];
  motion: { t: number; x: number; y: number; z: number }[];
  /** Solo en trazas sintéticas: velocidad real en m/s, muestreada en `t`. */
  truth?: { t: number; speed: number }[];
}

export interface ReplayPoint extends SpeedReading {
  t: number;
}

/**
 * Reproduce una traza en orden temporal y lee el motor cada `readEveryMs`.
 * Con `useMotion: false` se ignora el acelerómetro (solo GPS).
 */
export function replayTrace(
  trace: Trace,
  opts: { readEveryMs?: number; useMotion?: boolean; kalman?: KalmanOptions } = {},
): ReplayPoint[] {
  const readEvery = opts.readEveryMs ?? 100;
  const useMotion = opts.useMotion ?? true;
  type Ev = { t: number; kind: 0 | 1; i: number };
  const events: Ev[] = trace.gps.map((g, i) => ({ t: g.t, kind: 0 as const, i }));
  if (useMotion) {
    trace.motion.forEach((m, i) => events.push({ t: m.t, kind: 1, i }));
  }
  events.sort((a, b) => a.t - b.t || a.kind - b.kind);
  if (events.length === 0) return [];

  const engine = new SpeedEngine(opts.kalman);
  const out: ReplayPoint[] = [];
  let nextRead = events[0].t;
  for (const ev of events) {
    while (nextRead < ev.t) {
      out.push({ t: nextRead, ...engine.read(nextRead) });
      nextRead += readEvery;
    }
    if (ev.kind === 0) {
      engine.onGps(trace.gps[ev.i]);
    } else {
      const m = trace.motion[ev.i];
      engine.onMotion({ t: m.t, accel: { x: m.x, y: m.y, z: m.z } });
    }
  }
  out.push({ t: nextRead, ...engine.read(nextRead) });
  return out;
}
