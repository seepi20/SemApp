import { describe, expect, it } from 'vitest';
import { applyAccuracyRules, signalDisplay, describeDisplay, unknownReason, type SignalApproachState } from '../src';

const NOW = 1_800_000_000_000;

function st(p: Partial<SignalApproachState> = {}): SignalApproachState {
  return {
    id: 'n1',
    approachId: 'n1@90',
    lat: 36.72,
    lon: -4.42,
    approachHeading: 90,
    state: 'red',
    minEndTime: NOW + 12_000,
    maxEndTime: NOW + 12_000,
    likelyEndTime: NOW + 12_000,
    confidence: 0.95,
    source: 'official',
    lastUpdate: NOW,
    ...p,
  };
}

describe('reglas de exactitud', () => {
  it('dato oficial fresco: se muestra tal cual', () => {
    expect(applyAccuracyRules(st(), NOW)).toEqual(st());
  });

  it('oficial con más de 3 s sin actualizar → unknown', () => {
    expect(applyAccuracyRules(st({ lastUpdate: NOW - 3000 }), NOW).state).toBe('red'); // justo 3 s: vale
    const r = applyAccuracyRules(st({ lastUpdate: NOW - 3001 }), NOW);
    expect(r.state).toBe('unknown');
    expect(unknownReason(st({ lastUpdate: NOW - 3001 }), NOW)).toBe('stale');
  });

  it('la caducidad se mide con la hora del servidor que pasa en local', () => {
    const s = st({ lastUpdate: NOW, likelyEndTime: NOW + 20_000, minEndTime: NOW + 20_000, maxEndTime: NOW + 20_000 });
    expect(signalDisplay(s, NOW + 2000).kind).toBe('known');
    expect(signalDisplay(s, NOW + 3500).kind).toBe('unknown'); // sin mensajes nuevos, a gris
  });

  it('estimación con confianza < 0,6 → unknown; con 0,6 vale', () => {
    expect(applyAccuracyRules(st({ source: 'estimate', confidence: 0.59 }), NOW).state).toBe('unknown');
    expect(applyAccuracyRules(st({ source: 'estimate', confidence: 0.6 }), NOW).state).toBe('red');
  });

  it('la estimación no caduca a los 3 s (solo el dato oficial)', () => {
    expect(applyAccuracyRules(st({ source: 'estimate', confidence: 0.8, lastUpdate: NOW - 10_000 }), NOW).state).toBe('red');
  });

  it('simulado: se le aplican las dos reglas', () => {
    expect(applyAccuracyRules(st({ source: 'mock', lastUpdate: NOW - 3500 }), NOW).state).toBe('unknown');
    expect(applyAccuracyRules(st({ source: 'mock', confidence: 0.5 }), NOW).state).toBe('unknown');
    expect(applyAccuracyRules(st({ source: 'mock', confidence: 0.9 }), NOW).state).toBe('red');
  });

  it('nunca inventa un color: unknown no lleva tiempos, y sin tiempos no hay color', () => {
    const u = applyAccuracyRules(st({ lastUpdate: NOW - 9000 }), NOW);
    expect(u).toMatchObject({ state: 'unknown', minEndTime: null, maxEndTime: null, likelyEndTime: null });
    expect(applyAccuracyRules(st({ likelyEndTime: null }), NOW).state).toBe('unknown');
    expect(applyAccuracyRules(st({ state: 'blue' as never }), NOW).state).toBe('unknown');
  });

  it('tiempos incoherentes o vencidos → unknown (no adivina el color siguiente)', () => {
    expect(unknownReason(st({ minEndTime: NOW + 20_000 }), NOW)).toBe('inconsistent');
    expect(unknownReason(st({ likelyEndTime: NOW + 30_000 }), NOW)).toBe('inconsistent');
    const s = st({ lastUpdate: NOW, minEndTime: NOW + 1000, likelyEndTime: NOW + 1000, maxEndTime: NOW + 1000 });
    expect(unknownReason(s, NOW + 1500)).toBe('expired');
  });

  it('confianza NaN no cuenta como suficiente', () => {
    expect(applyAccuracyRules(st({ source: 'estimate', confidence: Number.NaN }), NOW).state).toBe('unknown');
  });
});

describe('qué se muestra', () => {
  it('min = max → número sólido', () => {
    const d = signalDisplay(st(), NOW);
    expect(d).toMatchObject({ kind: 'known', color: 'red', seconds: 12, approximate: false, text: '12' });
  });

  it('min ≠ max → "≈" y el valor probable', () => {
    const d = signalDisplay(st({ source: 'estimate', confidence: 0.8, minEndTime: NOW + 9000, likelyEndTime: NOW + 11_000, maxEndTime: NOW + 14_000 }), NOW);
    expect(d).toMatchObject({ kind: 'known', approximate: true, seconds: 11, text: '≈11' });
  });

  it('un dato oficial con margen se muestra con número sólido (el probable de la central)', () => {
    const d = signalDisplay(st({ minEndTime: NOW + 10_000, likelyEndTime: NOW + 12_000, maxEndTime: NOW + 13_000 }), NOW);
    expect(d).toMatchObject({ approximate: false, text: '12' });
  });

  it('el simulador con margen sí lleva "≈"', () => {
    const d = signalDisplay(st({ source: 'mock', minEndTime: NOW + 10_000, likelyEndTime: NOW + 12_000, maxEndTime: NOW + 13_000 }), NOW);
    expect(d.kind === 'known' && d.text).toBe('≈12');
  });

  it('la cuenta atrás baja cada segundo en local (redondeo hacia arriba)', () => {
    const s = st({ source: 'estimate', confidence: 0.9 }); // la estimación no caduca a los 3 s
    // Lo estimado siempre lleva ≈ aunque min = max.
    expect(signalDisplay(s, NOW)).toMatchObject({ text: '≈12', approximate: true });
    const at = (ms: number) => {
      const d = signalDisplay(s, NOW + ms);
      return d.kind === 'known' ? d.seconds : null;
    };
    expect([at(0), at(1), at(999), at(1000), at(5000), at(11_500), at(12_000)]).toEqual([12, 12, 12, 11, 7, 1, 0]);
  });

  it('un mensaje nuevo corrige la cuenta atrás', () => {
    const old = st({ likelyEndTime: NOW + 12_000, minEndTime: NOW + 12_000, maxEndTime: NOW + 12_000 });
    const corrected = st({ likelyEndTime: NOW + 15_000, minEndTime: NOW + 15_000, maxEndTime: NOW + 15_000, lastUpdate: NOW + 1000 });
    expect(signalDisplay(old, NOW + 1000)).toMatchObject({ seconds: 11 });
    expect(signalDisplay(corrected, NOW + 1000)).toMatchObject({ seconds: 14 });
  });

  it('sin dato (sin backend o sin conexión) → unknown', () => {
    expect(signalDisplay(null, NOW)).toEqual({ kind: 'unknown' });
    expect(signalDisplay(undefined, NOW)).toEqual({ kind: 'unknown' });
  });

  it('describe para lector de pantalla', () => {
    expect(describeDisplay(signalDisplay(st(), NOW))).toBe('rojo, cambia en 12 segundos');
    expect(describeDisplay({ kind: 'unknown' })).toBe('sin datos');
  });
});
