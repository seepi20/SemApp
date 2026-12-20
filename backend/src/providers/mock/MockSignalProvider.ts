import type { AppMode } from '../../config';
import { PRIORITY, type Approach, type ProviderReading, type SignalProvider } from '../types';

/** FNV-1a de 32 bits: el mismo semáforo da siempre el mismo ciclo. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** PRNG pequeño con semilla (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const between = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

/** Despeje "todo en rojo" entre los dos ejes del cruce. */
export const ALL_RED_MS = 2000;

/**
 * Ciclo de un cruce de dos ejes (p. ej. norte-sur y este-oeste):
 * verde eje 0 → ámbar eje 0 → todo rojo → verde eje 1 → ámbar eje 1 → todo rojo.
 * Verde 25-50 s, ámbar 3-4 s; el rojo de un eje = verde + ámbar del otro + 4 s (32-58 s).
 */
export interface MockCycle {
  green: [number, number];
  amber: [number, number];
  cycleMs: number;
  offsetMs: number;
}

export function cycleFor(signalId: string): MockCycle {
  const r = rng(hash32(signalId));
  const green: [number, number] = [between(r, 25, 50) * 1000, between(r, 25, 50) * 1000];
  const amber: [number, number] = [between(r, 3, 4) * 1000, between(r, 3, 4) * 1000];
  const cycleMs = green[0] + amber[0] + green[1] + amber[1] + 2 * ALL_RED_MS;
  return { green, amber, cycleMs, offsetMs: Math.floor((r() * cycleMs) / 1000) * 1000 };
}

/** Eje de una aproximación: 0 = llega de norte/sur, 1 = de este/oeste. */
export function axisOf(heading: number): 0 | 1 {
  const q = ((Math.round(heading / 90) % 4) + 4) % 4;
  return (q % 2) as 0 | 1;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Color exacto de un eje y cuándo acaba (hora del servidor). */
export function phaseAt(cycle: MockCycle, axis: 0 | 1, now: number): { state: ProviderReading['state']; endTime: number } {
  const shift = axis === 0 ? 0 : cycle.green[0] + cycle.amber[0] + ALL_RED_MS;
  const pos = mod(now + cycle.offsetMs - shift, cycle.cycleMs);
  const g = cycle.green[axis];
  const a = cycle.amber[axis];
  if (pos < g) return { state: 'green', endTime: now + (g - pos) };
  if (pos < g + a) return { state: 'amber', endTime: now + (g + a - pos) };
  return { state: 'red', endTime: now + (cycle.cycleMs - pos) };
}

/**
 * Calidad simulada del dato de cada aproximación, para ver en pantalla todos
 * los casos de las reglas: exacto (número sólido), con margen (≈) y poco
 * fiable (confianza < 0,6 → gris "sin datos").
 */
export type MockQuality = 'exact' | 'window' | 'weak';

export function qualityFor(approachId: string): { quality: MockQuality; confidence: number; marginMs: number } {
  const r = rng(hash32(`q:${approachId}`));
  const x = r();
  if (x < 0.5) return { quality: 'exact', confidence: 0.95, marginMs: 0 };
  if (x < 0.85) return { quality: 'window', confidence: 0.7 + r() * 0.15, marginMs: between(r, 2, 4) * 1000 };
  return { quality: 'weak', confidence: 0.4 + r() * 0.15, marginMs: between(r, 3, 6) * 1000 };
}

/**
 * Proveedor simulado. Solo existe en desarrollo y demo: en producción el
 * constructor falla, para que nunca llegue a un usuario un color inventado.
 */
export class MockSignalProvider implements SignalProvider {
  readonly name = 'mock';
  readonly source = 'mock' as const;
  readonly priority = PRIORITY.mock;

  constructor(mode: AppMode) {
    if (mode === 'production') throw new Error('MockSignalProvider no puede usarse en producción');
  }

  async read(approaches: readonly Approach[], serverNow: number): Promise<Map<string, ProviderReading>> {
    const out = new Map<string, ProviderReading>();
    for (const ap of approaches) {
      const { state, endTime } = phaseAt(cycleFor(ap.signalId), axisOf(ap.heading), serverNow);
      const q = qualityFor(ap.approachId);
      out.set(ap.approachId, {
        state,
        likelyEndTime: endTime,
        // (min puede quedar en el pasado: "puede cambiar ya". Así no varía cada tick.)
        minEndTime: endTime - q.marginMs,
        maxEndTime: endTime + q.marginMs,
        confidence: q.confidence,
        lastUpdate: serverNow,
      });
    }
    return out;
  }
}
