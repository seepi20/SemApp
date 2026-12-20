import { describe, expect, it } from 'vitest';
import { glosa, GLOSA_MIN_KMH, parseBbox, type SignalApproachState } from '../src';

const NOW = 1_800_000_000_000;

function st(p: Partial<SignalApproachState> = {}): SignalApproachState {
  return {
    id: 'n1',
    approachId: 'n1@90',
    lat: 36.72,
    lon: -4.42,
    approachHeading: 90,
    state: 'green',
    minEndTime: NOW + 20_000,
    maxEndTime: NOW + 20_000,
    likelyEndTime: NOW + 20_000,
    confidence: 1,
    source: 'official',
    lastUpdate: NOW,
    ...p,
  };
}

describe('GLOSA', () => {
  it('en verde da un rango que llega antes de que acabe, sin pasar del límite', () => {
    // 300 m en 18 s (20 s - 2 de margen) = 60 km/h → 60; límite 70.
    const r = glosa({ state: st(), serverNow: NOW, distanceM: 300, speedLimitKmh: 70 });
    expect(r).toEqual({ ok: true, advice: { minKmh: 60, maxKmh: 70, phase: 'green' } });
  });

  it('nunca recomienda por encima del límite: si no se llega en verde, nada', () => {
    const r = glosa({ state: st(), serverNow: NOW, distanceM: 300, speedLimitKmh: 50 });
    expect(r).toEqual({ ok: false, reason: 'too_late' });
  });

  it('en rojo da la velocidad que llega justo al ponerse verde, siempre ≤ límite', () => {
    const red = st({ state: 'red', minEndTime: NOW + 28_000, maxEndTime: NOW + 28_000, likelyEndTime: NOW + 28_000 });
    // 300 m en 30 s = 36 km/h → 35.
    expect(glosa({ state: red, serverNow: NOW, distanceM: 300, speedLimitKmh: 50 })).toEqual({
      ok: true,
      advice: { minKmh: 35, maxKmh: 35, phase: 'red' },
    });
    // Rojo casi acabado y lejos: con el límite ya se llega en verde → el límite, nunca más.
    const almost = st({ state: 'red', minEndTime: NOW + 1000, maxEndTime: NOW + 1000, likelyEndTime: NOW + 1000 });
    const r = glosa({ state: almost, serverNow: NOW, distanceM: 500, speedLimitKmh: 50 });
    expect(r.ok && r.advice.maxKmh).toBe(50);
  });

  it('en rojo largo y cerca no recomienda arrastrarse', () => {
    const red = st({ state: 'red', minEndTime: NOW + 60_000, maxEndTime: NOW + 60_000, likelyEndTime: NOW + 60_000 });
    expect(glosa({ state: red, serverNow: NOW, distanceM: 100, speedLimitKmh: 50 })).toEqual({ ok: false, reason: 'too_slow' });
  });

  it('nunca con datos estimados ni simulados', () => {
    for (const source of ['estimate', 'mock'] as const) {
      expect(glosa({ state: st({ source, confidence: 0.9 }), serverNow: NOW, distanceM: 300, speedLimitKmh: 70 })).toEqual({
        ok: false,
        reason: 'not_official',
      });
    }
  });

  it('sin dato, dato caducado, ámbar o sin límite: nada', () => {
    expect(glosa({ state: null, serverNow: NOW, distanceM: 300, speedLimitKmh: 70 }).ok).toBe(false);
    expect(glosa({ state: st({ state: 'unknown' }), serverNow: NOW, distanceM: 300, speedLimitKmh: 70 })).toEqual({ ok: false, reason: 'unknown' });
    expect(glosa({ state: st({ lastUpdate: NOW - 4000 }), serverNow: NOW, distanceM: 300, speedLimitKmh: 70 })).toEqual({ ok: false, reason: 'unknown' });
    expect(glosa({ state: st({ state: 'amber' }), serverNow: NOW, distanceM: 300, speedLimitKmh: 70 })).toEqual({ ok: false, reason: 'amber' });
    expect(glosa({ state: st(), serverNow: NOW, distanceM: 300, speedLimitKmh: null })).toEqual({ ok: false, reason: 'no_limit' });
    expect(glosa({ state: st(), serverNow: NOW, distanceM: 2000, speedLimitKmh: 70 })).toEqual({ ok: false, reason: 'distance' });
  });

  it('en verde usa el fin más temprano posible (minEndTime), no el probable', () => {
    // min 10 s, max 40 s: hay que llegar en 8 s → 300 m = 135 km/h → nada.
    const s = st({ minEndTime: NOW + 10_000, likelyEndTime: NOW + 25_000, maxEndTime: NOW + 40_000 });
    expect(glosa({ state: s, serverNow: NOW, distanceM: 300, speedLimitKmh: 90 }).ok).toBe(false);
  });

  it('propiedad: en miles de casos aleatorios nunca supera el límite ni baja del mínimo', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let i = 0; i < 5000; i++) {
      const state = (['green', 'red', 'amber'] as const)[Math.floor(rnd() * 3)];
      const end = NOW + rnd() * 90_000;
      const limit = 10 + Math.floor(rnd() * 111);
      const r = glosa({
        state: st({ state, minEndTime: end, maxEndTime: end, likelyEndTime: end }),
        serverNow: NOW,
        distanceM: rnd() * 1000,
        speedLimitKmh: limit,
      });
      if (r.ok) {
        expect(r.advice.maxKmh).toBeLessThanOrEqual(limit);
        expect(r.advice.minKmh).toBeLessThanOrEqual(r.advice.maxKmh);
        expect(r.advice.minKmh).toBeGreaterThanOrEqual(GLOSA_MIN_KMH);
      }
    }
  });
});

describe('parseBbox', () => {
  it('acepta oeste,sur,este,norte y rechaza cajas inválidas o enormes', () => {
    expect(parseBbox('-4.45,36.70,-4.40,36.74')).toEqual([-4.45, 36.7, -4.4, 36.74]);
    expect(parseBbox('-4.40,36.70,-4.45,36.74')).toBeNull();
    expect(parseBbox('-10,30,5,45')).toBeNull();
    expect(parseBbox('a,b,c,d')).toBeNull();
    expect(parseBbox(undefined)).toBeNull();
  });
});
