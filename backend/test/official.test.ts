import { describe, expect, it } from 'vitest';
import { signalDisplay } from '@semapp/shared';
import { SignalAggregator } from '../src/aggregator/aggregator';
import { DGT30Provider } from '../src/providers/dgt30/DGT30Provider';
import type { Dgt30Config } from '../src/providers/dgt30/config';
import { translateDgtMessage, translateDgtTopology } from '../src/providers/dgt30/translator';
import { phaseColor, translateMap } from '../src/providers/official/j2735';
import { moyToEpoch, timeMarkToEpoch } from '../src/providers/official/timing';
import type { Transport } from '../src/providers/official/transports';
import type { ProviderReading, SignalProvider } from '../src/providers/types';
import { AP_EAST, AP_FAR, AP_WEST, mapMsg, spatMsg, toMoy } from './helpers/officialFakes';

/** 2027-03-10 12:59:50 UTC: a 10 s de cambiar de hora (prueba la vuelta del TimeMark). */
const T0 = Date.UTC(2027, 2, 10, 12, 59, 50);

const noTransport: Transport = { start() {}, async stop() {} };
const CFG: Dgt30Config = {
  mqttUrl: 'mqtt://127.0.0.1:1',
  username: 'u',
  password: 'p',
  clientId: undefined,
  spatTopics: ['t/spat'],
  mapTopics: ['t/map'],
  rest: null,
  reconnectMs: 1000,
};

function dgtWithMap(now: () => number): DGT30Provider {
  const p = new DGT30Provider(CFG, now, noTransport);
  p.ingest(mapMsg(1234), 't/map');
  return p;
}

describe('tiempos J2735', () => {
  it('TimeMark: décimas dentro de la hora UTC, con vuelta a la hora siguiente', () => {
    // 12:59:55 → 35950 décimas
    expect(timeMarkToEpoch(35950, T0)).toBe(T0 + 5000);
    // 13:00:20 → 200 décimas: es la hora SIGUIENTE a la referencia.
    expect(timeMarkToEpoch(200, T0)).toBe(T0 + 30_000);
    expect(timeMarkToEpoch(36001, T0)).toBeNull(); // desconocido
    expect(timeMarkToEpoch(-1, T0)).toBeNull();
    expect(timeMarkToEpoch('12', T0)).toBeNull();
  });

  it('moy + timeStamp → hora del mensaje', () => {
    const { moy, timeStamp } = toMoy(T0 + 1234);
    expect(moyToEpoch(moy, timeStamp, T0)).toBe(T0 + 1234);
  });
});

describe('traductor DGT 3.0 (SPaT/MAP J2735 en JSON)', () => {
  it('SPaT → fase + cuenta atrás por grupo', () => {
    const t = translateDgtMessage(
      spatMsg(1234, T0, [
        { group: 2, eventState: 6, min: T0 + 12_000, max: T0 + 12_000, likely: T0 + 12_000 },
        { group: 1, eventState: 'stop-And-Remain', min: T0 + 20_000, max: T0 + 40_000, likely: T0 + 30_000 },
      ]),
      T0 + 300,
    );
    expect(t.topology).toEqual([]);
    expect(t.phases).toHaveLength(1);
    const p = t.phases[0];
    expect(p.key).toBe('0:1234');
    expect(p.timestamp).toBe(T0);
    expect(p.groups.get(2)).toEqual({ state: 'green', minEndTime: T0 + 12_000, maxEndTime: T0 + 12_000, likelyEndTime: T0 + 12_000 });
    expect(p.groups.get(1)).toEqual({ state: 'red', minEndTime: T0 + 20_000, maxEndTime: T0 + 40_000, likelyEndTime: T0 + 30_000 });
  });

  it('colores: solo los estados claros tienen color; apagado e intermitentes → unknown', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(phaseColor)).toEqual([
      'unknown', 'unknown', 'unknown', 'red', 'red', 'green', 'green', 'amber', 'amber', 'unknown',
    ]);
    expect(phaseColor('protected-Movement-Allowed')).toBe('green');
    expect(phaseColor('permissive_clearance')).toBe('amber');
    expect(phaseColor('inventado')).toBe('unknown');
    expect(phaseColor(42)).toBe('unknown');
  });

  it('MAP → brazos de entrada con rumbo de llegada y grupos (sin salidas ni pasos de peatones)', () => {
    const [t] = translateDgtTopology(mapMsg(1234));
    expect(t.key).toBe('0:1234');
    expect(t.lat).toBeCloseTo(40.41678, 6);
    const byHeading = Object.fromEntries(t.approaches.map((a) => [a.heading, a]));
    expect(Object.keys(byHeading).sort()).toEqual(['180', '90']);
    expect(byHeading[90]).toMatchObject({ signalGroups: [2, 3], straightGroup: 2 });
    expect(byHeading[180]).toMatchObject({ signalGroups: [1], straightGroup: 1 });
    // translateMap con el cuerpo sin envoltorio da lo mismo
    expect(translateMap((mapMsg(1234) as { value: Record<string, unknown> }).value)).toEqual([t]);
  });

  it('acepta SPATEM con cabecera y nombres camelCase', () => {
    const t = translateDgtMessage(
      {
        header: { protocolVersion: 2, messageID: 4, stationID: 1 },
        spat: {
          intersections: [
            { id: { id: 7 }, ...toMoy(T0), states: [{ signalGroup: 1, stateTimeSpeed: [{ eventState: 'protected-clearance', timing: { minEndTime: 35960, maxEndTime: 35960 } }] }] },
          ],
        },
      },
      T0,
    );
    expect(t.phases[0].groups.get(1)).toMatchObject({ state: 'amber', minEndTime: T0 + 6000, likelyEndTime: null });
  });

  it('un mensaje que no es SPaT ni MAP se rechaza (y se cuenta como malo)', () => {
    expect(() => translateDgtMessage({ hola: 1 }, T0)).toThrow();
    const p = new DGT30Provider(CFG, () => T0, noTransport);
    p.ingest({ hola: 1 }, 't/spat');
    p.ingest('texto', 't/spat');
    expect(p.status().badMessages).toBe(2);
  });
});

describe('DGT30Provider: del SPaT al semáforo del catálogo', () => {
  it('asocia el semáforo de OSM al cruce por posición (≤ 40 m) y rumbo (±45°), con el grupo recto', async () => {
    let now = T0;
    const p = dgtWithMap(() => now);
    now = T0 + 200;
    p.ingest(spatMsg(1234, T0, [{ group: 2, eventState: 6, min: T0 + 9000, max: T0 + 9000, likely: T0 + 9000 }, { group: 3, eventState: 3, min: T0 + 30_000, max: T0 + 30_000 }]), 't/spat');
    const r = await p.read([AP_EAST, AP_WEST, AP_FAR]);
    expect([...r.keys()]).toEqual([AP_EAST.approachId]); // el de 270° no tiene brazo; el lejano no tiene cruce
    expect(r.get(AP_EAST.approachId)).toEqual({
      state: 'green',
      minEndTime: T0 + 9000,
      maxEndTime: T0 + 9000,
      likelyEndTime: T0 + 9000,
      confidence: 1,
      lastUpdate: T0, // la hora del propio mensaje (más vieja que la de recepción)
    } satisfies ProviderReading);
  });

  it('nunca inventa: sin tiempos, sin máximo o en intermitente no da lectura', async () => {
    const p = dgtWithMap(() => T0);
    for (const s of [
      { group: 2, eventState: 6 }, // sin tiempos
      { group: 2, eventState: 6, min: T0 + 5000, likely: T0 + 6000 }, // sin máximo
      { group: 2, eventState: 9, min: T0 + 5000, max: T0 + 5000 }, // ámbar intermitente
      { group: 2, eventState: 1, min: T0 + 5000, max: T0 + 5000 }, // apagado
    ]) {
      p.ingest(spatMsg(1234, T0, [s]), 't/spat');
      expect((await p.read([AP_EAST])).size).toBe(0);
    }
  });

  it('min = max sin likelyTime → ese es el fin exacto', async () => {
    const p = dgtWithMap(() => T0);
    p.ingest(spatMsg(1234, T0, [{ group: 2, eventState: 'stop-And-Remain', min: T0 + 15_000, max: T0 + 15_000 }]), 't/spat');
    expect((await p.read([AP_EAST])).get(AP_EAST.approachId)).toMatchObject({ state: 'red', likelyEndTime: T0 + 15_000 });
  });
});

describe('reglas oficiales en el agregador', () => {
  const crowd: SignalProvider = {
    name: 'crowd',
    source: 'estimate',
    priority: 50,
    async read(aps, now) {
      return new Map(aps.map((a) => [a.approachId, { state: 'red' as const, minEndTime: now + 5000, maxEndTime: now + 9000, likelyEndTime: now + 7000, confidence: 0.8, lastUpdate: now }]));
    },
  };

  it('lo oficial tiene prioridad sobre lo colaborativo y se muestra con número sólido', async () => {
    const p = dgtWithMap(() => T0);
    p.ingest(spatMsg(1234, T0, [{ group: 2, eventState: 6, min: T0 + 9000, max: T0 + 12_000, likely: T0 + 10_000 }]), 't/spat');
    const agg = new SignalAggregator([crowd, p]);
    const [s] = await agg.resolve([AP_EAST], T0 + 1000);
    expect(s).toMatchObject({ source: 'official', state: 'green', likelyEndTime: T0 + 10_000 });
    const d = signalDisplay(s, T0 + 1000);
    expect(d).toMatchObject({ kind: 'known', approximate: false, text: '9' });
  });

  it('dato oficial de más de 3 s → unknown (y pasa a la siguiente fuente)', async () => {
    const p = dgtWithMap(() => T0);
    p.ingest(spatMsg(1234, T0, [{ group: 2, eventState: 6, min: T0 + 20_000, max: T0 + 20_000 }]), 't/spat');
    const alone = new SignalAggregator([p]);
    expect((await alone.resolve([AP_EAST], T0 + 3000))[0].state).toBe('green');
    const [stale] = await alone.resolve([AP_EAST], T0 + 3001);
    expect(stale).toMatchObject({ state: 'unknown', source: 'official', likelyEndTime: null });
    const [fallback] = await new SignalAggregator([crowd, p]).resolve([AP_EAST], T0 + 3001);
    expect(fallback).toMatchObject({ source: 'estimate', state: 'red' });
  });

  it('un mensaje que llega con retraso ya llega envejecido', async () => {
    const p = dgtWithMap(() => T0 + 4000); // recibido 4 s después de generarse
    p.ingest(spatMsg(1234, T0, [{ group: 2, eventState: 6, min: T0 + 20_000, max: T0 + 20_000 }]), 't/spat');
    const [s] = await new SignalAggregator([p]).resolve([AP_EAST], T0 + 4000);
    expect(s.state).toBe('unknown');
  });
});
