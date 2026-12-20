import { describe, expect, it } from 'vitest';
import { ALL_RED_MS, axisOf, cycleFor, MockSignalProvider, phaseAt, qualityFor } from '../src/providers/mock/MockSignalProvider';

const T0 = 1_800_000_000_000;

/** Recorre el ciclo segundo a segundo y mide cuánto dura cada color seguido. */
function runs(signalId: string, axis: 0 | 1, seconds: number) {
  const c = cycleFor(signalId);
  const out: { state: string; ms: number }[] = [];
  let prev = '';
  let start = 0;
  for (let t = 0; t <= seconds * 1000; t += 250) {
    const s = phaseAt(c, axis, T0 + t).state;
    if (s !== prev) {
      if (prev) out.push({ state: prev, ms: t - start });
      prev = s;
      start = t;
    }
  }
  return out.slice(1); // el primero puede estar cortado
}

describe('MockSignalProvider', () => {
  it('ciclos realistas: rojo 30-60 s, verde 25-50 s, ámbar 3-4 s', () => {
    for (let n = 0; n < 60; n++) {
      for (const axis of [0, 1] as const) {
        for (const r of runs(`node${n}`, axis, 400)) {
          if (r.state === 'green') expect(r.ms).toBeGreaterThanOrEqual(25_000), expect(r.ms).toBeLessThanOrEqual(50_000);
          if (r.state === 'amber') expect(r.ms).toBeGreaterThanOrEqual(3000), expect(r.ms).toBeLessThanOrEqual(4000);
          if (r.state === 'red') expect(r.ms).toBeGreaterThanOrEqual(30_000), expect(r.ms).toBeLessThanOrEqual(60_000);
        }
      }
    }
  });

  it('orden verde → ámbar → rojo, nunca rojo → ámbar', () => {
    const seq = runs('abc', 0, 300).map((r) => r.state);
    for (let i = 1; i < seq.length; i++) {
      const pair = `${seq[i - 1]}>${seq[i]}`;
      expect(['green>amber', 'amber>red', 'red>green']).toContain(pair);
    }
  });

  it('los dos ejes del cruce nunca están en verde a la vez, con despeje en rojo', () => {
    const c = cycleFor('cruce-1');
    for (let t = 0; t < c.cycleMs * 2; t += 100) {
      const a = phaseAt(c, 0, T0 + t).state;
      const b = phaseAt(c, 1, T0 + t).state;
      expect(a !== 'red' && b !== 'red').toBe(false);
    }
    expect(ALL_RED_MS).toBeGreaterThan(0);
  });

  it('el fin de fase es estable durante la fase y está en el futuro', () => {
    const c = cycleFor('estable');
    const a = phaseAt(c, 1, T0);
    const b = phaseAt(c, 1, T0 + 700);
    if (a.state === b.state) expect(b.endTime).toBe(a.endTime);
    expect(a.endTime).toBeGreaterThan(T0);
  });

  it('rumbo → eje: norte/sur 0, este/oeste 1', () => {
    expect([0, 180, 350, 10].map(axisOf)).toEqual([0, 0, 0, 0]);
    expect([90, 270, 100, -90].map(axisOf)).toEqual([1, 1, 1, 1]);
  });

  it('determinista y con los tres tipos de calidad', () => {
    expect(cycleFor('x')).toEqual(cycleFor('x'));
    const kinds = new Set(Array.from({ length: 200 }, (_, i) => qualityFor(`s${i}@0`).quality));
    expect([...kinds].sort()).toEqual(['exact', 'weak', 'window']);
  });

  it('lecturas coherentes: min ≤ probable ≤ max, fuente fresca', async () => {
    const p = new MockSignalProvider('development');
    const aps = Array.from({ length: 50 }, (_, i) => ({ approachId: `n${i}@90`, signalId: `n${i}`, lat: 36.7, lon: -4.4, heading: 90 }));
    const r = await p.read(aps, T0);
    expect(r.size).toBe(50);
    for (const v of r.values()) {
      expect(v.minEndTime).toBeLessThanOrEqual(v.likelyEndTime);
      expect(v.likelyEndTime).toBeLessThanOrEqual(v.maxEndTime);
      expect(v.likelyEndTime).toBeGreaterThan(T0);
      expect(v.lastUpdate).toBe(T0);
    }
  });

  it('prohibido en producción', () => {
    expect(() => new MockSignalProvider('production')).toThrow();
    expect(() => new MockSignalProvider('demo')).not.toThrow();
  });
});
