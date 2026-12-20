import type { Trace } from '../../src/features/speed/trace';

/** PRNG determinista (mulberry32) para que los tests sean reproducibles. */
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
  const u = Math.max(r(), 1e-12);
  const v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Tramos de aceleración longitudinal: [duración s, aceleración m/s²]. */
export type Profile = [number, number][];

export const URBAN_PROFILE: Profile = [
  [5, 0], // parado en un semáforo
  [7, 2.0], // arranca hasta 14 m/s (50 km/h)
  [20, 0], // crucero
  [4.67, -3.0], // frena hasta 0
  [6, 0], // parado
  [5, 2.5], // arranca hasta 12,5 m/s
  [15, 0],
  [3, -1.5], // frenada suave hasta 8 m/s
  [10, 0],
];

export interface SynthOptions {
  seed?: number;
  profile?: Profile;
  gpsNoise?: number;
  motionNoise?: number;
  /** Instantes (s) en los que el GPS da precisión mala (50 m). */
  badFixesAt?: number[];
  /** Hueco sin GPS [desde s, hasta s). */
  gap?: [number, number];
}

/**
 * Genera una traza con verdad conocida. El móvil va girado en el soporte
 * (rotación fija arbitraria), así el eje longitudinal no coincide con
 * ningún eje del sensor y el aprendizaje del eje se pone a prueba.
 */
export function synthTrace(opts: SynthOptions = {}): Trace {
  const r = rng(opts.seed ?? 42);
  const profile = opts.profile ?? URBAN_PROFILE;
  const gpsNoise = opts.gpsNoise ?? 0.4;
  const motionNoise = opts.motionNoise ?? 0.3;
  const bad = new Set(opts.badFixesAt ?? []);
  const total = profile.reduce((s, [d]) => s + d, 0);

  // Rotación del coche al móvil: eje delante del coche -> vector del móvil.
  const fwd = normalize({ x: 0.35, y: 0.8, z: -0.48 });
  const lat = normalize(cross(fwd, { x: 0, y: 0, z: 1 }));

  const t0 = 1_700_000_000_000;
  const dt = 0.01; // integración a 100 Hz
  let v = 0;
  let segIdx = 0;
  let segLeft = profile[0][0];
  const gps: Trace['gps'] = [];
  const motion: Trace['motion'] = [];
  const truth: Trace['truth'] = [];

  for (let step = 0; step * dt <= total + 1e-9; step++) {
    const s = step * dt;
    while (segLeft <= 1e-9 && segIdx < profile.length - 1) {
      segIdx++;
      segLeft = profile[segIdx][0];
    }
    let a = segLeft > 0 ? profile[segIdx][1] : 0;
    if (v <= 0 && a < 0) a = 0;
    const t = t0 + Math.round(s * 1000);

    if (step % 5 === 0) {
      // 20 Hz de acelerómetro, con algo de aceleración lateral y baches
      const aLat = 0.3 * Math.sin(s * 0.7);
      const bump = 0.15 * Math.sin(s * 13);
      motion.push({
        t,
        x: fwd.x * a + lat.x * aLat + gauss(r) * motionNoise,
        y: fwd.y * a + lat.y * aLat + gauss(r) * motionNoise,
        z: fwd.z * a + lat.z * aLat + bump + gauss(r) * motionNoise,
      });
      truth.push({ t, speed: v });
    }
    if (step % 100 === 0) {
      const sec = Math.round(s);
      const inGap = opts.gap && sec >= opts.gap[0] && sec < opts.gap[1];
      if (!inGap) {
        const isBad = bad.has(sec);
        gps.push({
          t,
          speed: Math.max(0, v + gauss(r) * (isBad ? 3 : gpsNoise)),
          accuracy: isBad ? 50 : 4 + r() * 3,
        });
      }
    }
    v = Math.max(0, v + a * dt);
    segLeft -= dt;
  }

  return { meta: { name: 'sintetica-urbana', synthetic: true }, gps, motion, truth };
}

type V = { x: number; y: number; z: number };
function normalize(v: V): V {
  const n = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / n, y: v.y / n, z: v.z / n };
}
function cross(a: V, b: V): V {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}
