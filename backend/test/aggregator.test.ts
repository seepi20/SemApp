import { describe, expect, it } from 'vitest';
import type { SignalSource } from '@semapp/shared';
import { SignalAggregator } from '../src/aggregator/aggregator';
import { defaultProviders } from '../src/app';
import { loadConfig } from '../src/config';
import type { Approach, ProviderReading, SignalProvider } from '../src/providers/types';

const NOW = 1_800_000_000_000;
const AP: Approach = { approachId: 'n1@90', signalId: 'n1', lat: 36.72, lon: -4.42, heading: 90 };

function fake(name: string, source: SignalSource, priority: number, reading: Partial<ProviderReading> | null | 'throw'): SignalProvider {
  return {
    name,
    source,
    priority,
    async read(aps) {
      if (reading === 'throw') throw new Error('caído');
      const m = new Map<string, ProviderReading>();
      if (reading) {
        for (const a of aps) {
          m.set(a.approachId, {
            state: 'green',
            minEndTime: NOW + 10_000,
            maxEndTime: NOW + 10_000,
            likelyEndTime: NOW + 10_000,
            confidence: 0.9,
            lastUpdate: NOW,
            ...reading,
          });
        }
      }
      return m;
    },
  };
}

describe('agregador por prioridad', () => {
  it('elige la fuente más fiable (oficial antes que estimación y simulado)', async () => {
    const agg = new SignalAggregator([
      fake('mock', 'mock', 0, { state: 'red' }),
      fake('dgt', 'official', 100, { state: 'green' }),
      fake('crowd', 'estimate', 50, { state: 'amber', minEndTime: NOW + 1000, likelyEndTime: NOW + 2000, maxEndTime: NOW + 3000 }),
    ]);
    const [s] = await agg.resolve([AP], NOW);
    expect(s).toMatchObject({ source: 'official', state: 'green', id: 'n1', approachHeading: 90 });
  });

  it('si el oficial está caducado (> 3 s) baja a la siguiente fuente válida', async () => {
    const agg = new SignalAggregator([
      fake('dgt', 'official', 100, { lastUpdate: NOW - 4000 }),
      fake('crowd', 'estimate', 50, { state: 'red', confidence: 0.75, minEndTime: NOW + 5000, likelyEndTime: NOW + 7000, maxEndTime: NOW + 9000 }),
    ]);
    const [s] = await agg.resolve([AP], NOW);
    expect(s).toMatchObject({ source: 'estimate', state: 'red' });
  });

  it('si ninguna pasa las reglas → unknown, sin color ni tiempos', async () => {
    const agg = new SignalAggregator([
      fake('dgt', 'official', 100, { lastUpdate: NOW - 4000 }),
      fake('crowd', 'estimate', 50, { confidence: 0.4 }),
    ]);
    const [s] = await agg.resolve([AP], NOW);
    expect(s).toMatchObject({ state: 'unknown', minEndTime: null, maxEndTime: null, likelyEndTime: null });
  });

  it('sin proveedores o sin lectura → unknown (nunca inventa)', async () => {
    expect((await new SignalAggregator([]).resolve([AP], NOW))[0].state).toBe('unknown');
    expect((await new SignalAggregator([fake('a', 'official', 1, null)]).resolve([AP], NOW))[0].state).toBe('unknown');
  });

  it('un proveedor que falla no tumba a los demás', async () => {
    const agg = new SignalAggregator([fake('dgt', 'official', 100, 'throw'), fake('mock', 'mock', 0, { state: 'red' })]);
    expect((await agg.resolve([AP], NOW))[0]).toMatchObject({ source: 'mock', state: 'red' });
  });

  it('el simulador solo se activa en desarrollo y demo', () => {
    expect(defaultProviders(loadConfig({ APP_MODE: 'development' })).map((p) => p.name)).toEqual(['mock']);
    expect(defaultProviders(loadConfig({ APP_MODE: 'demo' })).map((p) => p.name)).toEqual(['mock']);
    expect(defaultProviders(loadConfig({ APP_MODE: 'production', ALLOWED_ORIGINS: 'https://x.github.io' }))).toEqual([]);
    expect(loadConfig({ NODE_ENV: 'production', ALLOWED_ORIGINS: 'https://x.github.io' }).mode).toBe('production');
    expect(() => loadConfig({ APP_MODE: 'production' })).toThrow(/ALLOWED_ORIGINS/);
  });
});
