import { describe, expect, it } from 'vitest';
import { trimEnds, trimRange } from '@semapp/shared';
import { detectPasses } from '../src/crowd/detect';
import { estimateCycle, MIN_ONSETS, predictAt, type CycleModel } from '../src/crowd/estimator';
import { slotOf } from '../src/crowd/time';
import type { CrowdEvent } from '../src/crowd/types';
import { madrid, rng, SIGNAL, synthTrip, trueState, TZ, type TruePlan } from './helpers/synthCrowd';

const AP = 'n123@90';
const DAY = 86_400_000;
const WEEK = 7 * DAY;
// Miércoles 16-12-2026, 08:40 en Madrid.
const NOW = madrid(2026, 12, 16, 8, 40);
const PLAN_8H: TruePlan = { cycleS: 90, greenStartS: 17, greenS: 38 };
const PLAN_18H: TruePlan = { cycleS: 120, greenStartS: 64, greenS: 50 };

/** Eventos de `trips` coches por día, en la hora local `hour`, los `weeks` miércoles anteriores (y hoy). */
function eventsFor(plan: TruePlan | ((t: number) => 'green' | 'red'), opts: { seed: number; trips: number; weeks: number; hour: number; days?: number[] }): CrowdEvent[] {
  const r = rng(opts.seed);
  const out: CrowdEvent[] = [];
  for (let w = 0; w <= opts.weeks; w++) {
    const day0 = madrid(2026, 12, 16, opts.hour) - w * WEEK;
    for (let i = 0; i < opts.trips; i++) {
      const start = day0 + Math.floor(r() * 50 * 60_000);
      if (start + 5 * 60_000 > NOW + DAY && w === 0) continue;
      const pts = synthTrip({ start, plan, r });
      for (const p of detectPasses(pts, [SIGNAL])) for (const e of p.events) out.push({ approachId: AP, kind: e.kind, t: e.t });
    }
  }
  return out;
}

const circDiff = (a: number, b: number, c: number) => {
  const d = Math.abs((((a - b) % c) + c) % c);
  return Math.min(d, c - d);
};

/** % de instantes (en la hora de `at`) en que la predicción, cuando la hay, coincide con la realidad. */
function hitRate(model: CycleModel, plan: TruePlan, at: number): { hits: number; known: number; total: number } {
  let hits = 0;
  let known = 0;
  let total = 0;
  for (let t = at; t < at + 15 * 60_000; t += 7_300) {
    total++;
    const p = predictAt(model, t, TZ);
    if (!p) continue;
    known++;
    if (p.state === trueState(plan, t)) hits++;
  }
  return { hits, known, total };
}

describe('recorte de 300 m', () => {
  const line = (n: number, stepM: number) =>
    Array.from({ length: n }, (_, i) => ({ lat: SIGNAL.lat, lon: SIGNAL.lon + (i * stepM) / 89_300 }));

  it('quita los primeros y los últimos 300 m', () => {
    const pts = line(101, 10); // 1 km, un punto cada 10 m
    const [a, b] = trimRange(pts, 300, 300);
    // (±1 punto por el redondeo y porque los saltos < 10 m no suman)
    expect(a).toBeGreaterThanOrEqual(29);
    expect(a).toBeLessThanOrEqual(33);
    expect(b).toBeGreaterThanOrEqual(68);
    expect(b).toBeLessThanOrEqual(72);
  });

  it('un trayecto de menos de 600 m no deja nada', () => {
    expect(trimEnds(line(50, 10))).toEqual([]);
  });
});

describe('detección de paradas y arranques', () => {
  it('parado en rojo: red_seen al parar y green_onset cerca del inicio real del verde', () => {
    const r = rng(7);
    // Llega en rojo seguro: empieza justo al acabar el verde.
    const base = madrid(2026, 12, 16, 8, 10);
    const slot = slotOf(base, TZ).start;
    const greenEnd = slot + (PLAN_8H.greenStartS + PLAN_8H.greenS + 10 * PLAN_8H.cycleS) * 1000;
    const pts = synthTrip({ start: greenEnd - 30_000, plan: PLAN_8H, r, fromM: -500, toM: 300 });
    const [pass] = detectPasses(pts, [SIGNAL]);
    expect(pass.observed).toBe('stopped');
    expect(pass.approachHeading).toBeGreaterThan(80);
    expect(pass.approachHeading).toBeLessThan(100);
    const onset = pass.events.find((e) => e.kind === 'green_onset')!;
    const trueOnset = greenEnd + (PLAN_8H.cycleS - PLAN_8H.greenS) * 1000;
    expect(Math.abs(onset.t - trueOnset)).toBeLessThan(2500);
    expect(trueState(PLAN_8H, pass.events.find((e) => e.kind === 'red_seen')!.t)).toBe('red');
  });

  it('pasa en verde sin parar: green_seen', () => {
    const r = rng(8);
    const slot = slotOf(madrid(2026, 12, 16, 8, 10), TZ).start;
    const greenStart = slot + (PLAN_8H.greenStartS + 10 * PLAN_8H.cycleS) * 1000;
    // A ~12 m/s, 500 m = ~40 s: llega a mitad del verde.
    const pts = synthTrip({ start: greenStart - 25_000, plan: PLAN_8H, r, fromM: -500, toM: 300, cruise: 12 });
    const [pass] = detectPasses(pts, [SIGNAL]);
    expect(pass.observed).toBe('passed');
    expect(pass.events).toEqual([{ kind: 'green_seen', t: expect.any(Number) }]);
  });

  it('ignora semáforos por los que no pasa', () => {
    const pts = synthTrip({ start: NOW, plan: PLAN_8H, r: rng(9) });
    expect(detectPasses(pts, [{ id: 'lejos', lat: SIGNAL.lat + 0.01, lon: SIGNAL.lon }])).toEqual([]);
  });
});

describe('estimador de ciclos (trazas sintéticas con semilla)', () => {
  it('recupera el ciclo, el reparto y el desfase de un plan conocido', () => {
    const events = eventsFor(PLAN_8H, { seed: 42, trips: 12, weeks: 3, hour: 8 });
    const m = estimateCycle(events, NOW, TZ)!;
    expect(m).not.toBeNull();
    expect(Math.abs(m.cycleS - PLAN_8H.cycleS)).toBeLessThan(0.5);
    expect(circDiff(m.greenStartS, PLAN_8H.greenStartS, PLAN_8H.cycleS)).toBeLessThan(2.5);
    expect(Math.abs(m.greenS - PLAN_8H.greenS)).toBeLessThan(5);
    expect(m.confidence).toBeGreaterThanOrEqual(0.6);
    const h = hitRate(m, PLAN_8H, NOW - 30 * 60_000);
    expect(h.known / h.total).toBeGreaterThan(0.6); // cerca de los cambios sale "sin datos"
    expect(h.hits / h.known).toBeGreaterThan(0.95);
  });

  it('la predicción lleva margen (≈) y nunca es exacta', () => {
    const m = estimateCycle(eventsFor(PLAN_8H, { seed: 43, trips: 12, weeks: 3, hour: 8 }), NOW, TZ)!;
    let checked = 0;
    for (let t = NOW; t < NOW + 5 * 60_000; t += 3_100) {
      const p = predictAt(m, t, TZ);
      if (!p) continue;
      checked++;
      expect(p.maxEndTime - p.minEndTime).toBeGreaterThanOrEqual(3000);
      expect(p.likelyEndTime).toBeGreaterThan(t);
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('con pocos datos no hay modelo → unknown', () => {
    const events = eventsFor(PLAN_8H, { seed: 5, trips: 3, weeks: 0, hour: 8 });
    const onsets = events.filter((e) => e.kind === 'green_onset').length;
    expect(onsets).toBeLessThan(MIN_ONSETS);
    expect(estimateCycle(events, NOW, TZ)).toBeNull();
  });

  it('semáforo sin ciclo fijo (actuado): confianza < 0,6 → predicción unknown', () => {
    // Cambia en momentos aleatorios: verde 20-60 s, rojo 20-60 s.
    const r = rng(99);
    const changes: { t: number; s: 'green' | 'red' }[] = [];
    let t = madrid(2026, 11, 1, 0);
    let s: 'green' | 'red' = 'green';
    while (t < NOW + DAY) {
      changes.push({ t, s });
      t += (20 + r() * 40) * 1000;
      s = s === 'green' ? 'red' : 'green';
    }
    const actuated = (x: number) => {
      let lo = 0;
      let hi = changes.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (changes[mid].t <= x) lo = mid;
        else hi = mid - 1;
      }
      return changes[lo].s;
    };
    const m = estimateCycle(eventsFor(actuated, { seed: 11, trips: 12, weeks: 3, hour: 8 }), NOW, TZ);
    if (m) {
      expect(m.confidence).toBeLessThan(0.6);
      for (let x = NOW; x < NOW + 10 * 60_000; x += 5000) expect(predictAt(m, x, TZ)).toBeNull();
    }
  });

  it('franjas distintas: 08 h con ciclo de 90 s y 18 h con ciclo de 120 s', () => {
    const e8 = eventsFor(PLAN_8H, { seed: 1, trips: 12, weeks: 3, hour: 8 });
    const e18 = eventsFor(PLAN_18H, { seed: 2, trips: 12, weeks: 3, hour: 18 });
    const all = [...e8, ...e18];
    const at18 = madrid(2026, 12, 16, 18, 40);
    const key = (t: number) => slotOf(t, TZ).key;
    const m8 = estimateCycle(all.filter((e) => key(e.t) === key(NOW)), NOW, TZ)!;
    const m18 = estimateCycle(all.filter((e) => key(e.t) === key(at18)), at18, TZ)!;
    expect(Math.abs(m8.cycleS - 90)).toBeLessThan(0.5);
    expect(Math.abs(m18.cycleS - 120)).toBeLessThan(0.5);
    expect(circDiff(m18.greenStartS, PLAN_18H.greenStartS, 120)).toBeLessThan(2.5);
    expect(Math.abs(m18.greenS - PLAN_18H.greenS)).toBeLessThan(5);
    const h = hitRate(m18, PLAN_18H, at18 - 30 * 60_000);
    expect(h.hits / h.known).toBeGreaterThan(0.95);
    // Mezclar franjas estropea el modelo: por eso se separan.
    const mixed = estimateCycle(all, NOW, TZ);
    expect(mixed === null || mixed.confidence < m8.confidence).toBe(true);
  });

  it('las franjas son por día de la semana y hora local', () => {
    const wed8 = slotOf(madrid(2026, 12, 16, 8, 59, 59), TZ);
    const wed9 = slotOf(madrid(2026, 12, 16, 9, 0, 0), TZ);
    const sat8 = slotOf(madrid(2026, 12, 19, 8, 30), TZ);
    expect(wed8.key).toBe('d3h08');
    expect(wed9.key).toBe('d3h09');
    expect(sat8.key).toBe('d6h08');
    expect(wed8.dayTypeKey).toBe('lab-h08');
    expect(sat8.dayTypeKey).toBe('sab-h08');
    expect(wed8.start).toBe(madrid(2026, 12, 16, 8));
  });
});


describe('estimador de ciclos: robustez (Fase 8)', () => {
  it('el resultado no depende de la semilla de las trazas', () => {
    for (const seed of [1, 7, 21, 64, 300]) {
      const m = estimateCycle(eventsFor(PLAN_8H, { seed, trips: 12, weeks: 3, hour: 8 }), NOW, TZ);
      expect(m).not.toBeNull();
      expect(Math.abs(m!.cycleS - PLAN_8H.cycleS)).toBeLessThan(1);
      expect(circDiff(m!.greenStartS, PLAN_8H.greenStartS, PLAN_8H.cycleS)).toBeLessThan(3);
    }
  });

  it('un 10 % de arranques falsos (GPS que salta, coche que se cuela) no rompe el ciclo', () => {
    const events = eventsFor(PLAN_8H, { seed: 42, trips: 12, weeks: 3, hour: 8 });
    const r = rng(7);
    const onsets = events.filter((e) => e.kind === 'green_onset');
    const fakes = onsets
      .slice(0, Math.ceil(onsets.length * 0.1))
      .map((e) => ({ ...e, t: e.t + Math.floor((0.2 + r() * 0.6) * PLAN_8H.cycleS * 1000) }));
    const m = estimateCycle([...events, ...fakes], NOW, TZ);
    expect(m).not.toBeNull();
    expect(Math.abs(m!.cycleS - PLAN_8H.cycleS)).toBeLessThan(1);
    expect(circDiff(m!.greenStartS, PLAN_8H.greenStartS, PLAN_8H.cycleS)).toBeLessThan(4);
  });
});
