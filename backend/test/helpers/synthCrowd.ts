import type { TracePoint } from '@semapp/shared';
import { slotOf } from '../../src/crowd/time';

/** PRNG con semilla (mulberry32): los tests salen siempre igual. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gauss(r: () => number): number {
  const u = Math.max(1e-12, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

export const TZ = 'Europe/Madrid';

/** Plan de tiempos fijo "real" del semáforo de prueba. */
export interface TruePlan {
  cycleS: number;
  /** Fase del inicio del verde desde el inicio de la hora local. */
  greenStartS: number;
  /** Verde + ámbar (lo que se puede pasar). */
  greenS: number;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

export function trueState(plan: TruePlan, t: number): 'green' | 'red' {
  const p = mod((t - slotOf(t, TZ).start) / 1000 - plan.greenStartS, plan.cycleS);
  return p < plan.greenS ? 'green' : 'red';
}

/** Semáforo de prueba: Alameda Principal (Málaga). La calle va de oeste a este. */
export const SIGNAL = { id: 'n123', lat: 36.7182, lon: -4.4241 };
const M_PER_DEG_LAT = 111_320;
const mPerDegLon = M_PER_DEG_LAT * Math.cos((SIGNAL.lat * Math.PI) / 180);

/** Punto a `s` metros del semáforo por la calle (negativo = antes, hacia el oeste). */
export function along(s: number, lateral = 0): { lat: number; lon: number } {
  return { lat: SIGNAL.lat + lateral / M_PER_DEG_LAT, lon: SIGNAL.lon + s / mPerDegLon };
}

export interface TripOptions {
  /** Cuándo empieza (ms epoch), a `fromM` metros del semáforo. */
  start: number;
  plan: TruePlan | ((t: number) => 'green' | 'red');
  r: () => number;
  fromM?: number;
  toM?: number;
  cruise?: number;
  /** Plan "actuado": el semáforo no sigue ningún ciclo. */
}

/**
 * Coche que cruza el semáforo de oeste a este (rumbo 90°): va a ~12 m/s; si
 * ve rojo frena y para en la línea (o detrás de 0-3 coches de cola), espera al
 * verde, reacciona (1 s + la onda de la cola + ruido) y acelera a 2 m/s².
 * Puntos a 1 Hz con ruido GPS (2 m de posición, 0,3 m/s de velocidad).
 */
export function synthTrip(o: TripOptions): TracePoint[] {
  const { r } = o;
  const state = typeof o.plan === 'function' ? o.plan : (t: number) => trueState(o.plan as TruePlan, t);
  const cruise = o.cruise ?? 11 + r() * 3;
  const queueM = Math.floor(r() * 4) * 7;
  const stopAt = -2 - queueM;
  const dt = 0.1;
  let s = o.fromM ?? -700;
  const end = o.toM ?? 700;
  let v = cruise;
  let t = o.start;
  let mode: 'drive' | 'brake' | 'stopped' | 'go' = 'drive';
  let goAt = 0;
  let wasRed = false;
  let committed = false;
  const pts: TracePoint[] = [];
  let nextSample = o.start;
  while (s < end && t - o.start < 20 * 60_000) {
    const st = state(t);
    if (mode === 'drive' && s < stopAt && st === 'red' && !committed) {
      const d = stopAt - s;
      // Demasiado cerca para frenar con comodidad: pasa (zona de dilema).
      if (d < (v * v) / (2 * 4)) committed = true;
      else if (d <= (v * v) / (2 * 3) + 15) mode = 'brake';
    }
    if (mode === 'brake') {
      const d = stopAt - s;
      if (st === 'green' && d > 3) mode = 'drive';
      else if (d <= 0.3 || v <= 0.05) {
        mode = 'stopped';
        v = 0;
        wasRed = true;
      } else v = Math.max(0, v - ((v * v) / (2 * Math.max(d, 0.5))) * dt);
    }
    if (mode === 'stopped') {
      if (st === 'green' && wasRed) {
        // Primer instante de verde visto: arranca tras la reacción y la onda de la cola.
        goAt = t + (1000 + (queueM / 6) * 1000 + gauss(r) * 400);
        wasRed = false;
      }
      if (!wasRed && goAt && t >= goAt) mode = 'go';
    }
    if (mode === 'go' || mode === 'drive') v = Math.min(cruise, v + 2 * dt);
    if (mode === 'go' && v >= cruise) mode = 'drive';
    s += v * dt;
    t += dt * 1000;
    if (t >= nextSample) {
      const p = along(s + gauss(r) * 2, gauss(r) * 2);
      pts.push({
        t: Math.round(t),
        lat: p.lat,
        lon: p.lon,
        speed: Math.max(0, v + gauss(r) * 0.3),
        heading: 90,
        accuracy: 5,
      });
      nextSample += 1000;
    }
  }
  return pts;
}

/** Ms epoch de una fecha/hora local de Madrid (invierno, UTC+1). */
export function madrid(y: number, m: number, d: number, hh: number, mm = 0, ss = 0): number {
  return Date.UTC(y, m - 1, d, hh - 1, mm, ss);
}
