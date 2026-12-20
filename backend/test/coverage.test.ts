import { describe, expect, it } from 'vitest';
import type { Bbox } from '@semapp/shared';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { buildCoverage } from '../src/coverage';
import type { CrowdService } from '../src/crowd/service';
import type { OfficialProvider } from '../src/providers/official/base';
import { MemoryCatalog } from '../src/store/catalog';

const NOW = 1_800_000_000_000;
const BOX: Bbox = [-3.72, 40.40, -3.69, 40.43];

function fakeOfficial(list: { key: string; lat: number; lon: number }[]): OfficialProvider {
  return { name: 'dgt30', intersectionsIn: () => list } as unknown as OfficialProvider;
}
const fakeCrowd = (withModel: Set<string>) =>
  ({
    hasEstimate: async (approachId: string) => withModel.has(approachId),
    progress: async () => null,
    issue: async () => null,
  }) as unknown as CrowdService;

describe('cobertura (Fase 7)', () => {
  it('clasifica cada cruce en oficial, estimado o sin datos', async () => {
    const catalog = new MemoryCatalog();
    const [a] = await catalog.resolveApproaches([{ id: 'osmA', lat: 40.4168, lon: -3.7038, approachHeading: 90 }]);
    const [b] = await catalog.resolveApproaches([{ id: 'osmB', lat: 40.42, lon: -3.70, approachHeading: 180 }]);
    await catalog.resolveApproaches([{ id: 'osmC', lat: 40.41, lon: -3.71, approachHeading: 0 }]);
    await catalog.resolveApproaches([{ id: 'fuera', lat: 41, lon: -3.7, approachHeading: 0 }]);
    const r = await buildCoverage(BOX, {
      catalog,
      // Cruce oficial a ~10 m de osmA y otro que nadie ha pedido aún.
      official: [fakeOfficial([{ key: '1:10', lat: 40.41689, lon: -3.7038 }, { key: '1:11', lat: 40.425, lon: -3.695 }])],
      crowd: fakeCrowd(new Set([b.approachId, a.approachId])),
      now: () => NOW,
    });
    const byId = Object.fromEntries(r.crossings.map((c) => [c.id, c.type]));
    expect(byId).toEqual({ osmA: 'official', osmB: 'estimate', osmC: 'none', 'official:dgt30:1:11': 'official' });
    expect(r.counts).toEqual({ official: 2, estimate: 1, none: 1 });
    expect(r.truncated).toBe(false);
  });

  it('sin fuentes, todo sin datos (el simulador no es cobertura)', async () => {
    const catalog = new MemoryCatalog();
    await catalog.resolveApproaches([{ id: 'osmA', lat: 40.4168, lon: -3.7038, approachHeading: 90 }]);
    const r = await buildCoverage(BOX, { catalog, official: [], crowd: null, now: () => NOW });
    expect(r.crossings).toEqual([{ id: 'osmA', lat: 40.4168, lon: -3.7038, type: 'none' }]);
  });

  it('GET /coverage valida la caja y responde con CORS', async () => {
    const { app } = await buildApp(loadConfig({ APP_MODE: 'demo' }), { logger: false, now: () => NOW });
    try {
      const bad = await app.inject({ method: 'GET', url: '/coverage?bbox=-10,30,5,45' });
      expect(bad.statusCode).toBe(400);
      const ok = await app.inject({
        method: 'GET',
        url: '/coverage?bbox=-4.45,36.70,-4.40,36.74',
        headers: { origin: 'http://localhost:8794' },
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:8794');
      expect(ok.json()).toMatchObject({ crossings: [], counts: { official: 0, estimate: 0, none: 0 }, truncated: false });
    } finally {
      await app.close();
    }
  });
});
