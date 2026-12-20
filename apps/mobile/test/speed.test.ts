import fs from 'node:fs';
import path from 'node:path';
import { AxisLearner } from '../src/features/speed/axisLearner';
import { SpeedKalman } from '../src/features/speed/kalman';
import { SpeedEngine, PREDICT_HORIZON_MS, STALE_MS } from '../src/features/speed/speedEngine';
import { replayTrace, type ReplayPoint, type Trace } from '../src/features/speed/trace';
import { gauss, rng, synthTrace } from './helpers/synthTrace';

function truthAt(trace: Trace): (t: number) => number {
  const truth = trace.truth ?? [];
  return (t: number) => {
    // la verdad va a 20 Hz: se busca la muestra anterior más cercana
    let lo = 0;
    let hi = truth.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (truth[mid].t <= t) lo = mid;
      else hi = mid - 1;
    }
    return truth[lo].speed;
  };
}

function rmse(errors: number[]): number {
  return Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length);
}

/** Error de lo que se vería en pantalla mostrando el último GPS válido tal cual. */
function heldGpsErrors(trace: Trace, reads: ReplayPoint[], truth: (t: number) => number) {
  const valid = trace.gps.filter((g) => g.speed !== null && (g.accuracy ?? 99) <= 20);
  const errs: number[] = [];
  let j = -1;
  for (const r of reads) {
    while (j + 1 < valid.length && valid[j + 1].t <= r.t) j++;
    if (j >= 0) errs.push((valid[j].speed as number) - truth(r.t));
  }
  return errs;
}

function filteredErrors(reads: ReplayPoint[], truth: (t: number) => number, skipMs = 2000) {
  const t0 = reads[0].t;
  return reads
    // Los tramos con señal débil se avisan en pantalla y no cuentan como error.
    .filter((r) => r.t - t0 >= skipMs && r.speed !== null && !r.weakSignal)
    .map((r) => (r.speed as number) - truth(r.t));
}

describe('SpeedKalman', () => {
  it('converge a una velocidad constante y reduce el ruido', () => {
    const r = rng(7);
    const kf = new SpeedKalman();
    const raw: number[] = [];
    const filt: number[] = [];
    for (let i = 0; i < 120; i++) {
      kf.predict(1);
      const z = 20 + gauss(r) * 0.8;
      kf.updateSpeed(z, 0.64);
      if (i > 10) {
        raw.push(z - 20);
        filt.push(kf.speed - 20);
      }
    }
    const meanErr = filt.reduce((s, e) => s + e, 0) / filt.length;
    expect(Math.abs(meanErr)).toBeLessThan(0.3);
    expect(rmse(filt)).toBeLessThan(rmse(raw));
  });

  it('nunca da velocidad negativa', () => {
    const kf = new SpeedKalman();
    kf.updateSpeed(1, 0.1);
    kf.updateAccel(-5, 0.01);
    for (let i = 0; i < 20; i++) kf.predict(0.5);
    expect(kf.speed).toBeGreaterThanOrEqual(0);
  });
});

describe('SpeedEngine: reglas de las lecturas', () => {
  const t0 = 1_000_000;

  it('sin datos no inventa velocidad', () => {
    const e = new SpeedEngine();
    expect(e.read(t0)).toMatchObject({ speed: null, weakSignal: true });
  });

  it('descarta lecturas con precisión mala o sin velocidad', () => {
    const e = new SpeedEngine();
    e.onGps({ t: t0, speed: 10, accuracy: 50 });
    e.onGps({ t: t0 + 1000, speed: null, accuracy: 5 });
    e.onGps({ t: t0 + 2000, speed: -1, accuracy: 5 });
    expect(e.read(t0 + 2000).speed).toBeNull();
    e.onGps({ t: t0 + 3000, speed: 10, accuracy: 5 });
    expect(e.read(t0 + 3000).speed).toBeCloseTo(10, 5);
  });

  it('ignora lecturas fuera de orden', () => {
    const e = new SpeedEngine();
    e.onGps({ t: t0 + 1000, speed: 10, accuracy: 5 });
    e.onGps({ t: t0, speed: 30, accuracy: 5 });
    expect(e.read(t0 + 1000).speed).toBeCloseTo(10, 5);
  });

  it('marca señal débil tras el horizonte y quita el número al caducar', () => {
    const e = new SpeedEngine();
    e.onGps({ t: t0, speed: 10, accuracy: 5 });
    expect(e.read(t0 + 500).weakSignal).toBe(false);
    expect(e.read(t0 + PREDICT_HORIZON_MS + 1).weakSignal).toBe(true);
    expect(e.read(t0 + STALE_MS + 1).speed).toBeNull();
  });

  it('marca señal débil si la última lectura se descartó', () => {
    const e = new SpeedEngine();
    e.onGps({ t: t0, speed: 10, accuracy: 5 });
    e.onGps({ t: t0 + 1000, speed: 10, accuracy: 40 });
    expect(e.read(t0 + 1100).weakSignal).toBe(true);
  });

  it('muestra 0 parado en vez de un número que baila', () => {
    const e = new SpeedEngine();
    e.onGps({ t: t0, speed: 0.3, accuracy: 5 });
    expect(e.read(t0).speed).toBe(0);
  });
});

describe('AxisLearner', () => {
  it('aprende un eje girado y proyecta la aceleración longitudinal', () => {
    const r = rng(3);
    const fwd = { x: 0.6, y: 0, z: 0.8 };
    const learner = new AxisLearner();
    for (let i = 0; i < 60; i++) {
      const a = 2.5 * Math.sin(i / 4);
      learner.addSample(
        { x: fwd.x * a + gauss(r) * 0.1, y: gauss(r) * 0.1, z: fwd.z * a + gauss(r) * 0.1 },
        a + gauss(r) * 0.2,
      );
    }
    expect(learner.isCalibrated).toBe(true);
    expect(learner.project({ x: fwd.x * 1.5, y: 0, z: fwd.z * 1.5 })).toBeCloseTo(1.5, 0);
  });

  it('no se da por calibrado con datos sin relación', () => {
    const r = rng(9);
    const learner = new AxisLearner();
    for (let i = 0; i < 60; i++) {
      learner.addSample({ x: gauss(r), y: gauss(r), z: gauss(r) }, gauss(r) * 2);
    }
    expect(learner.isCalibrated).toBe(false);
  });
});

describe('Traza sintética urbana (verdad conocida)', () => {
  const trace = synthTrace({ badFixesAt: [15, 40], gap: [62, 67] });
  const truth = truthAt(trace);
  const withMotion = replayTrace(trace);
  const gpsOnly = replayTrace(trace, { useMotion: false });

  it('nunca da NaN ni velocidad negativa', () => {
    for (const p of withMotion) {
      if (p.speed !== null) {
        expect(Number.isFinite(p.speed)).toBe(true);
        expect(p.speed).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('el filtro se equivoca menos que mostrar el GPS tal cual', () => {
    const filt = rmse(filteredErrors(withMotion, truth));
    const held = rmse(heldGpsErrors(trace, withMotion, truth));
    expect(filt).toBeLessThan(held);
  });

  it('el acelerómetro calibrado mejora al filtro solo con GPS', () => {
    expect(withMotion[withMotion.length - 1].accelCalibrated).toBe(true);
    expect(rmse(filteredErrors(withMotion, truth))).toBeLessThan(
      rmse(filteredErrors(gpsOnly, truth)),
    );
  });

  it('en el hueco de GPS marca señal débil y no extrapola sin límite', () => {
    const t0 = trace.gps[0].t;
    const inGap = withMotion.filter((p) => p.t - t0 >= 64500 && p.t - t0 < 66500);
    expect(inGap.length).toBeGreaterThan(0);
    for (const p of inGap) expect(p.weakSignal).toBe(true);
  });
});

describe('Trazas grabadas (test/fixtures/traces)', () => {
  const dir = path.join(__dirname, 'fixtures', 'traces');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : [];

  it('la carpeta de trazas existe', () => {
    expect(fs.existsSync(dir)).toBe(true);
  });

  it.each(files.length ? files : ['(ninguna)'])('%s: lecturas sanas', (file) => {
    if (file === '(ninguna)') return;
    const trace = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as Trace;
    const reads = replayTrace(trace);
    let prev: number | null = null;
    for (const p of reads) {
      if (p.speed === null) {
        prev = null;
        continue;
      }
      expect(Number.isFinite(p.speed)).toBe(true);
      expect(p.speed).toBeGreaterThanOrEqual(0);
      // Ningún turismo cambia más de 1,5 m/s en 100 ms (≈1,5 g).
      if (prev !== null) expect(Math.abs(p.speed - prev)).toBeLessThan(1.5);
      prev = p.speed;
    }
  });
});
