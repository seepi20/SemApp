import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { SignalAggregator } from '../src/aggregator/aggregator';
import { loadConfig } from '../src/config';
import { DGT30Provider } from '../src/providers/dgt30/DGT30Provider';
import { dgt30ConfigFromEnv, type Dgt30Config } from '../src/providers/dgt30/config';
import type { SignalProvider } from '../src/providers/types';
import { AP_EAST, mapMsg, spatMsg, startBroker, startHttp, waitFor, type FakeBroker, type FakeHttp } from './helpers/officialFakes';

/** Credenciales de PRUEBA del broker local (no son de ningún servicio real). */
const TEST_USER = 'semapp-test';
const TEST_PASS = 'solo-para-tests';
const NO_CITIES = { MUNICIPAL_CITIES_DIR: 'G:/no-existe-semapp-cities' };

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!().catch(() => undefined);
});

describe('DGT 3.0: configuración por entorno', () => {
  it('sin credenciales queda desactivado y dice por qué', () => {
    const r = dgt30ConfigFromEnv({}, 'demo');
    expect(r).toEqual({ ok: false, reason: expect.stringContaining('sin credenciales') });
  });

  it('con credenciales a medias dice qué falta (sin mostrar valores)', () => {
    const r = dgt30ConfigFromEnv({ DGT30_MQTT_URL: 'mqtts://broker.test:8883', DGT30_MQTT_PASSWORD: 'x' }, 'demo');
    expect(r).toEqual({ ok: false, reason: 'faltan variables: DGT30_MQTT_USERNAME, DGT30_SPAT_TOPICS' });
  });

  it('exige topología y cifrado en producción', () => {
    const base = { DGT30_MQTT_URL: 'mqtt://broker.test', DGT30_MQTT_USERNAME: 'u', DGT30_MQTT_PASSWORD: 'p', DGT30_SPAT_TOPICS: 'a/#' };
    expect(dgt30ConfigFromEnv(base, 'demo')).toMatchObject({ ok: false, reason: expect.stringContaining('sin topología') });
    expect(dgt30ConfigFromEnv({ ...base, DGT30_MAP_TOPICS: 'b/#' }, 'production')).toMatchObject({ ok: false, reason: expect.stringContaining('cifrada') });
    expect(dgt30ConfigFromEnv({ ...base, DGT30_REST_URL: 'https://api.test', DGT30_TOPOLOGY_PATH: '/v1/x' }, 'demo')).toMatchObject({
      ok: false,
      reason: expect.stringContaining('DGT30_CERT_PATH'),
    });
    const ok = dgt30ConfigFromEnv({ ...base, DGT30_SPAT_TOPICS: 'a/#, c/#', DGT30_MAP_TOPICS: 'b/#' }, 'demo');
    expect(ok).toMatchObject({ ok: true, config: { spatTopics: ['a/#', 'c/#'], mapTopics: ['b/#'], rest: null } });
  });

  it('sin credenciales el backend arranca igual: /health lo marca inactivo y las demás fuentes siguen', async () => {
    const cfg = loadConfig({ APP_MODE: 'demo', ...NO_CITIES });
    const { app } = await buildApp(cfg, { logger: false });
    cleanup.push(() => app.close());
    await app.ready();
    const h = (await app.inject({ method: 'GET', url: '/health' })).json();
    expect(h.ok).toBe(true);
    expect(h.providers).toEqual(['crowd', 'mock']);
    expect(h.official).toEqual([expect.objectContaining({ name: 'dgt30', active: false, connected: false, reason: expect.stringContaining('sin credenciales') })]);
    expect((await app.inject({ method: 'GET', url: '/time' })).statusCode).toBe(200);
  });

  it('con credenciales aparece activo en /health (y lo oficial va primero en el agregador)', async () => {
    const broker = await startBroker({ username: TEST_USER, password: TEST_PASS });
    cleanup.push(() => broker.close());
    const cfg = loadConfig({
      APP_MODE: 'demo',
      ...NO_CITIES,
      DGT30_MQTT_URL: broker.url,
      DGT30_MQTT_USERNAME: TEST_USER,
      DGT30_MQTT_PASSWORD: TEST_PASS,
      DGT30_SPAT_TOPICS: 'semapp/test/spat',
      DGT30_MAP_TOPICS: 'semapp/test/map',
    });
    const { app } = await buildApp(cfg, { logger: false });
    cleanup.push(() => app.close());
    await app.ready();
    const health = async () => (await app.inject({ method: 'GET', url: '/health' })).json();
    expect((await health()).providers).toEqual(['dgt30', 'crowd', 'mock']);
    await waitFor(async () => (await health()).official[0].connected, 5000, 'conexión al broker');
    expect((await health()).official[0]).toMatchObject({ name: 'dgt30', active: true, connected: true, reason: null });
    // La contraseña nunca sale en /health.
    expect(JSON.stringify(await health())).not.toContain(TEST_PASS);
  });
});

describe('DGT 3.0 con broker MQTT y REST locales', () => {
  let broker: FakeBroker;
  let rest: FakeHttp;
  let tokenCalls = 0;
  let topologyCalls = 0;

  async function setup(opts: { expireFirstToken?: boolean } = {}) {
    tokenCalls = 0;
    topologyCalls = 0;
    broker = await startBroker({ username: TEST_USER, password: TEST_PASS });
    cleanup.push(() => broker.close());
    rest = await startHttp((req) => {
      if (req.url === '/v1/token') {
        tokenCalls++;
        return { status: 200, body: { issuedAt: Date.now(), expiration: Date.now() + 3_600_000, token: `Bearer tok${tokenCalls}` } };
      }
      if (req.url === '/v1/semaforos/topologia') {
        topologyCalls++;
        if (opts.expireFirstToken && req.headers.authorization === 'Bearer tok1') return { status: 400, body: { code: 6, message: 'Expired token received' } };
        if (!req.headers.authorization?.startsWith('Bearer tok')) return { status: 401, body: {} };
        return { status: 200, body: [mapMsg(1234)] };
      }
      return { status: 404, body: {} };
    });
    cleanup.push(() => rest.close());
    const cfg: Dgt30Config = {
      mqttUrl: broker.url,
      username: TEST_USER,
      password: TEST_PASS,
      clientId: undefined,
      spatTopics: ['semapp/test/spat'],
      mapTopics: [],
      rest: { baseUrl: rest.url, topologyPath: '/v1/semaforos/topologia', certPath: undefined, certPassphrase: undefined, refreshMs: 3_600_000 },
      reconnectMs: 150,
    };
    const p = new DGT30Provider(cfg);
    cleanup.push(() => p.stop());
    await p.start();
    await waitFor(() => p.status().connected, 5000, 'conexión al broker');
    return p;
  }

  async function publishGreen(p: DGT30Provider, endInMs = 20_000) {
    const now = Date.now();
    await broker.publish('semapp/test/spat', spatMsg(1234, now, [{ group: 2, eventState: 6, min: now + endInMs, max: now + endInMs }]));
    return waitFor(async () => {
      const r = (await p.read([AP_EAST])).get(AP_EAST.approachId);
      return r && r.lastUpdate >= now - 100 ? r : null;
    }, 5000, 'SPaT recibido');
  }

  it('topología por REST con token, fases por MQTT → lectura oficial con cuenta atrás', async () => {
    const p = await setup();
    expect(p.status()).toMatchObject({ intersections: 1, connected: true });
    expect(tokenCalls).toBe(1);
    const r = await publishGreen(p, 20_000);
    expect(r.state).toBe('green');
    expect(r.likelyEndTime - Date.now()).toBeGreaterThan(18_000);
    expect(r.likelyEndTime - Date.now()).toBeLessThanOrEqual(20_100);
  });

  it('token caducado (HTTP 400, code 6): pide otro y repite la petición', async () => {
    const p = await setup({ expireFirstToken: true });
    expect(tokenCalls).toBe(2);
    expect(topologyCalls).toBe(2);
    expect(p.status()).toMatchObject({ intersections: 1, reason: null });
  });

  it('si se cae el broker: el dato pasa a unknown a los 3 s y se reconecta solo', async () => {
    const p = await setup();
    await publishGreen(p);
    const agg = new SignalAggregator([p]);
    expect((await agg.resolve([AP_EAST], Date.now()))[0].state).toBe('green');

    await broker.close();
    await waitFor(() => !p.status().connected, 5000, 'detectar la caída');
    // Sin mensajes nuevos, pasados 3 s ya no se muestra color.
    expect((await agg.resolve([AP_EAST], Date.now() + 3100))[0]).toMatchObject({ state: 'unknown', likelyEndTime: null });

    await broker.restart();
    await waitFor(() => p.status().connected, 8000, 'reconexión');
    const r = await publishGreen(p, 15_000);
    expect(r.state).toBe('green');
    expect((await agg.resolve([AP_EAST], Date.now()))[0]).toMatchObject({ state: 'green', source: 'official' });
  });

  it('credenciales MQTT incorrectas: no conecta y no rompe nada', async () => {
    broker = await startBroker({ username: TEST_USER, password: TEST_PASS });
    cleanup.push(() => broker.close());
    const p = new DGT30Provider({ mqttUrl: broker.url, username: TEST_USER, password: 'mal', clientId: undefined, spatTopics: ['x'], mapTopics: ['y'], rest: null, reconnectMs: 5000 });
    cleanup.push(() => p.stop());
    await p.start();
    await waitFor(() => p.status().reason, 5000, 'error de conexión');
    expect(p.status().connected).toBe(false);
    const crowd: SignalProvider = { name: 'crowd', source: 'estimate', priority: 50, read: async () => new Map() };
    const [s] = await new SignalAggregator([p, crowd]).resolve([AP_EAST], Date.now());
    expect(s.state).toBe('unknown');
  });
});
