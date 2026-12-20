import { describe, expect, it } from 'vitest';
import { distanceMeters, type CrossingReport, type TracePoint, type TraceUpload } from '@semapp/shared';
import { SignalAggregator } from '../src/aggregator/aggregator';
import { buildApp, defaultProviders } from '../src/app';
import { loadConfig } from '../src/config';
import { MIN_VALIDATIONS } from '../src/crowd/accuracy';
import { CrowdService, TRIP_IDLE_MS } from '../src/crowd/service';
import { MemoryCrowdStore } from '../src/crowd/store';
import { CrowdEstimateProvider } from '../src/providers/crowd/CrowdEstimateProvider';
import { MockSignalProvider } from '../src/providers/mock/MockSignalProvider';
import type { Approach, ProviderReading, SignalProvider } from '../src/providers/types';
import { MemoryCatalog } from '../src/store/catalog';
import { along, madrid, rng, SIGNAL, synthTrip, trueState, TZ, type TruePlan } from './helpers/synthCrowd';

const DAY = 86_400_000;
const NOW = madrid(2026, 12, 16, 8, 40);
const PLAN: TruePlan = { cycleS: 90, greenStartS: 17, greenS: 38 };
let tripSeq = 0;
const newTripId = () => `trip_${String(++tripSeq).padStart(12, '0')}`;

function upload(points: TracePoint[], o: Partial<TraceUpload> = {}): TraceUpload {
  return {
    v: 1,
    tripId: o.tripId ?? newTripId(),
    seq: 0,
    final: true,
    sentAt: points.length ? points[points.length - 1].t + 1000 : NOW,
    points,
    signals: [SIGNAL],
    crossings: [],
    ...o,
  };
}

function setup(now = () => NOW) {
  const store = new MemoryCrowdStore();
  const catalog = new MemoryCatalog();
  const crowd = new CrowdService({ store, catalog, now, tz: TZ });
  return { store, catalog, crowd };
}

/** 12 coches por día en la franja de las 08 h de los 4 últimos miércoles. */
async function feed(crowd: CrowdService, seed = 3): Promise<void> {
  const r = rng(seed);
  for (let w = 0; w <= 3; w++) {
    for (let i = 0; i < 12; i++) {
      const start = madrid(2026, 12, 16, 8) - w * 7 * DAY + Math.floor(r() * 30 * 60_000);
      const pts = synthTrip({ start, plan: PLAN, r });
      const res = await crowd.ingest(upload(pts), pts[pts.length - 1].t + 1000);
      expect(res.ok).toBe(true);
    }
  }
}

describe('CrowdService: subida, recorte y trayectos', () => {
  it('junta los trozos de un trayecto, recorta 300 m por cada extremo y lo procesa al cerrar', async () => {
    const { store, crowd } = setup();
    const pts = synthTrip({ start: NOW - 10 * 60_000, plan: PLAN, r: rng(1) });
    const tripId = newTripId();
    const third = Math.ceil(pts.length / 3);
    const parts = [pts.slice(0, third), pts.slice(third, 2 * third), pts.slice(2 * third)];
    for (let seq = 0; seq < 3; seq++) {
      const res = await crowd.ingest(upload(parts[seq], { tripId, seq, final: seq === 2 }), parts[seq].at(-1)!.t + 1000);
      expect(res.ok).toBe(true);
      expect(store.counts.traces).toBe(seq === 2 ? 1 : 0); // nada se guarda hasta cerrar
    }
    // Un reintento del último trozo no duplica.
    expect(await crowd.ingest(upload(parts[2], { tripId, seq: 2, final: true }), NOW)).toMatchObject({ ok: true, accepted: { points: 0 } });
    const saved = (store as unknown as { traces: { points: TracePoint[] }[] }).traces[0].points;
    expect(saved.length).toBeLessThan(pts.length);
    expect(distanceMeters(saved[0], pts[0])).toBeGreaterThanOrEqual(300);
    expect(distanceMeters(saved.at(-1)!, pts.at(-1)!)).toBeGreaterThanOrEqual(300);
    expect(store.counts.events).toBeGreaterThan(0);
  });

  it('un trayecto abandonado (sin final) se cierra solo a los 20 min', async () => {
    let now = NOW;
    const { store, crowd } = setup(() => now);
    const pts = synthTrip({ start: NOW - 10 * 60_000, plan: PLAN, r: rng(2) });
    await crowd.ingest(upload(pts, { final: false }), NOW);
    expect(crowd.openTrips).toBe(1);
    now = NOW + TRIP_IDLE_MS + 1000;
    await crowd.maintenance(now);
    expect(crowd.openTrips).toBe(0);
    expect(store.counts.traces).toBe(1);
  });

  it('corrige el reloj del móvil con sentAt', async () => {
    const { store, crowd } = setup();
    const pts = synthTrip({ start: NOW - 10 * 60_000, plan: PLAN, r: rng(4) });
    const skew = 95_000; // el móvil va 95 s adelantado
    const skewed = pts.map((p) => ({ ...p, t: p.t + skew }));
    const recv = pts.at(-1)!.t + 1000;
    await crowd.ingest(upload(skewed, { sentAt: recv + skew }), recv);
    const saved = (store as unknown as { traces: { points: TracePoint[] }[] }).traces[0].points;
    const orig = pts.find((p) => p.lat === saved[0].lat && p.lon === saved[0].lon)!;
    expect(saved[0].t).toBe(orig.t);
  });

  it('borra lo que tenga más de 30 días', async () => {
    let now = NOW;
    const { store, crowd } = setup(() => now);
    await feed(crowd);
    expect(store.counts.events).toBeGreaterThan(0);
    now = NOW + 31 * DAY;
    await crowd.maintenance(now);
    expect(store.counts).toEqual({ traces: 0, events: 0, crossings: 0, issues: 0 });
  });
});

describe('CrowdEstimateProvider en el agregador', () => {
  const official: SignalProvider = {
    name: 'dgt',
    source: 'official',
    priority: 100,
    async read(aps: readonly Approach[], now: number) {
      const m = new Map<string, ProviderReading>();
      for (const a of aps) m.set(a.approachId, { state: 'amber', minEndTime: now + 2000, maxEndTime: now + 2000, likelyEndTime: now + 2000, confidence: 1, lastUpdate: now });
      return m;
    },
  };

  it('estima el color real con su margen y va por encima del simulador y por debajo de lo oficial', async () => {
    const { catalog, crowd } = setup();
    await feed(crowd);
    const [ap] = await catalog.resolveApproaches([{ ...SIGNAL, approachHeading: 92 }]);
    const provider = new CrowdEstimateProvider(crowd);
    const agg = new SignalAggregator([new MockSignalProvider('development'), provider]);
    let known = 0;
    let hits = 0;
    for (let t = NOW; t < NOW + 10 * 60_000; t += 4_100) {
      const [s] = await agg.resolve([ap], t);
      if (s.source !== 'estimate') continue; // sin estimación segura → baja al simulador
      known++;
      if (s.state === trueState(PLAN, t)) hits++;
      expect(s.confidence).toBeGreaterThanOrEqual(0.6);
      expect(s.maxEndTime! - s.minEndTime!).toBeGreaterThan(0);
    }
    expect(known).toBeGreaterThan(80);
    expect(hits / known).toBeGreaterThan(0.95);

    const withOfficial = new SignalAggregator([provider, official]);
    expect((await withOfficial.resolve([ap], NOW))[0].source).toBe('official');
  });

  it('sin datos colaborativos: unknown (nunca un color inventado)', async () => {
    const { catalog, crowd } = setup();
    const [ap] = await catalog.resolveApproaches([{ ...SIGNAL, approachHeading: 90 }]);
    const [s] = await new SignalAggregator([new CrowdEstimateProvider(crowd)]).resolve([ap], NOW);
    expect(s.state).toBe('unknown');
  });

  it('defaultProviders: colaborativo en todos los modos, simulador solo fuera de producción', () => {
    const { crowd } = setup();
    expect(defaultProviders(loadConfig({ APP_MODE: 'demo' }), crowd).map((p) => p.name)).toEqual(['crowd', 'mock']);
    const prod = loadConfig({ APP_MODE: 'production', ALLOWED_ORIGINS: 'https://x.github.io' });
    expect(defaultProviders(prod, crowd).map((p) => p.name)).toEqual(['crowd']);
  });
});

describe('validación continua: precisión por cruce y por fuente', () => {
  const crossing = (p: Partial<CrossingReport>, t: number): CrossingReport => ({
    signalId: SIGNAL.id,
    lat: SIGNAL.lat,
    lon: SIGNAL.lon,
    approachHeading: 90,
    t,
    predicted: 'red',
    source: 'mock',
    observed: 'stopped',
    ...p,
  });

  async function trip(crowd: CrowdService, i: number, crossings: (t: number) => CrossingReport[]) {
    const pts = synthTrip({ start: NOW - DAY + i * 600_000, plan: PLAN, r: rng(100 + i) });
    const tCross = pts.reduce((b, p) => (distanceMeters(p, SIGNAL) < distanceMeters(b, SIGNAL) ? p : b)).t;
    await crowd.ingest(upload(pts, { crossings: crossings(tCross) }), pts.at(-1)!.t + 1000);
  }

  it('calcula la precisión por cruce y fuente y degrada a unknown la fuente que falla', async () => {
    const { catalog, crowd } = setup();
    for (let i = 0; i < MIN_VALIDATIONS + 2; i++) {
      await trip(crowd, i, (t) => [
        // El simulador decía rojo y el coche pasó: falla siempre.
        crossing({ source: 'mock', predicted: 'red', observed: 'passed' }, t),
        // La estimación decía verde y pasó: acierta (salvo una vez).
        crossing({ source: 'estimate', predicted: i === 0 ? 'red' : 'green', observed: 'passed' }, t),
        // Ámbar o sin datos no cuentan.
        crossing({ source: 'official', predicted: 'amber', observed: 'passed' }, t),
      ]);
    }
    const by = Object.fromEntries(crowd.accuracy.bySource().map((s) => [s.source, s]));
    expect(by.mock).toMatchObject({ total: MIN_VALIDATIONS + 2, hits: 0, accuracy: 0 });
    expect(by.estimate.accuracy).toBeCloseTo(0.9, 2);
    expect(by.official).toBeUndefined();
    const rows = crowd.accuracy.list();
    expect(rows.find((r) => r.source === 'mock')).toMatchObject({ signalId: SIGNAL.id, degraded: true });
    expect(rows.find((r) => r.source === 'estimate')).toMatchObject({ degraded: false });

    const [ap] = await catalog.resolveApproaches([{ ...SIGNAL, approachHeading: 90 }]);
    const agg = new SignalAggregator([new MockSignalProvider('development')], crowd.accuracy);
    for (let t = NOW; t < NOW + 60_000; t += 5000) expect((await agg.resolve([ap], t))[0].state).toBe('unknown');
  });

  it('los cruces dentro de los 300 m recortados no se guardan', async () => {
    const { store, crowd } = setup();
    const pts = synthTrip({ start: NOW - DAY, plan: PLAN, r: rng(7) });
    const start = along(-690);
    await crowd.ingest(
      upload(pts, { crossings: [crossing({ signalId: 'cerca-origen', lat: start.lat, lon: start.lon }, pts[1].t)] }),
      pts.at(-1)!.t + 1000,
    );
    expect(store.counts.crossings).toBe(0);
  });
});

describe('endpoint POST /crowd/traces', () => {
  async function app(env: Record<string, string> = {}) {
    const { app } = await buildApp(loadConfig({ APP_MODE: 'development', ...env }), { logger: false, now: () => NOW });
    return app;
  }

  it('acepta una subida válida y rechaza las mal formadas o con campos de más', async () => {
    const a = await app();
    const pts = synthTrip({ start: NOW - 10 * 60_000, plan: PLAN, r: rng(5) });
    const ok = await a.inject({ method: 'POST', url: '/crowd/traces', payload: upload(pts, { sentAt: NOW }) });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ ok: true, accepted: { points: pts.length } });

    const extra = await a.inject({ method: 'POST', url: '/crowd/traces', payload: { ...upload(pts, { sentAt: NOW }), userId: 'u1' } });
    expect(extra.statusCode).toBe(400);
    const badTrip = await a.inject({ method: 'POST', url: '/crowd/traces', payload: upload(pts, { tripId: 'corto', sentAt: NOW }) });
    expect(badTrip.statusCode).toBe(400);
    const badPoint = await a.inject({
      method: 'POST',
      url: '/crowd/traces',
      payload: upload([{ ...pts[0], lat: 200 }], { sentAt: NOW }),
    });
    expect(badPoint.statusCode).toBe(400);
    const notJson = await a.inject({ method: 'POST', url: '/crowd/traces', payload: 'hola', headers: { 'content-type': 'text/plain' } });
    expect(notJson.statusCode).toBeGreaterThanOrEqual(400);

    const acc = await a.inject({ method: 'GET', url: '/crowd/accuracy' });
    expect(acc.json()).toEqual({ bySource: [], byApproach: [] });
    await a.close();
  });

  it('CORS: preflight para la PWA y, en producción, solo los orígenes permitidos', async () => {
    const a = await app({ APP_MODE: 'production', ALLOWED_ORIGINS: 'https://yo.github.io' });
    const pre = await a.inject({ method: 'OPTIONS', url: '/crowd/traces', headers: { origin: 'https://yo.github.io' } });
    expect(pre.statusCode).toBe(204);
    expect(pre.headers['access-control-allow-origin']).toBe('https://yo.github.io');
    const evil = await a.inject({ method: 'POST', url: '/crowd/traces', headers: { origin: 'https://malo.example' }, payload: upload([], { sentAt: NOW }) });
    expect(evil.statusCode).toBe(403);
    await a.close();
  });

  it('con CROWD_ENABLED=0 no existe', async () => {
    const a = await app({ CROWD_ENABLED: '0' });
    expect((await a.inject({ method: 'POST', url: '/crowd/traces', payload: {} })).statusCode).toBe(404);
    await a.close();
  });
});

describe('extremo a extremo: subida por HTTP → estado estimado por WebSocket', () => {
  it('tras subir trayectos, el WebSocket entrega el semáforo como estimado con ≈', async () => {
    const { default: WebSocket } = await import('ws');
    const { signalDisplay } = await import('@semapp/shared');
    const t0 = Date.now();
    const now = () => NOW + (Date.now() - t0);
    const { app } = await buildApp(loadConfig({ APP_MODE: 'demo', PORT: '0', HOST: '127.0.0.1', CROWD_UPLOAD_LIMIT: '1000' }), { logger: false, now });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    if (!addr || typeof addr === 'string') throw new Error('sin puerto');
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const r = rng(3);
      for (let w = 0; w <= 3; w++) {
        for (let i = 0; i < 12; i++) {
          const start = madrid(2026, 12, 16, 8) - w * 7 * DAY + Math.floor(r() * 30 * 60_000);
          const pts = synthTrip({ start, plan: PLAN, r });
          const res = await fetch(`${base}/crowd/traces`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(upload(pts, { sentAt: now() })),
          });
          expect(res.status).toBe(200);
        }
      }
      // (los puntos llevan su hora real; sentAt = ahora → sin corrección de reloj)
      const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`);
      const seen: { state: string; source: string; text: string }[] = [];
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('sin estimación por WebSocket')), 8000);
        ws.on('open', () => ws.send(JSON.stringify({ type: 'subscribe', position: SIGNAL, signals: [{ ...SIGNAL, approachHeading: 90 }] })));
        ws.on('message', (d) => {
          const m = JSON.parse(String(d));
          if (m.type !== 'signals') return;
          for (const s of m.signals) {
            const disp = signalDisplay(s, m.serverTime);
            seen.push({ state: s.state, source: s.source, text: disp.kind === 'known' ? disp.text : 'sin datos' });
            if (s.source === 'estimate' && s.state !== 'unknown') {
              clearTimeout(timeout);
              resolve();
            }
          }
        });
      });
      ws.close();
      const est = seen.find((s) => s.source === 'estimate' && s.state !== 'unknown')!;
      expect(est.text.startsWith('≈')).toBe(true);
    } finally {
      await app.close();
    }
  }, 20_000);
});

describe('freno a abusos', () => {
  it('pasado el límite de subidas por IP responde 429', async () => {
    const { app } = await buildApp(loadConfig({ APP_MODE: 'development', CROWD_UPLOAD_LIMIT: '2' }), { logger: false, now: () => NOW });
    const body = upload([], { sentAt: NOW });
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await app.inject({ method: 'POST', url: '/crowd/traces', payload: { ...body, tripId: newTripId() } })).statusCode);
    expect(codes).toEqual([200, 200, 429]);
    await app.close();
  });
});
