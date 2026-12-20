import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { SignalAggregator } from '../src/aggregator/aggregator';
import { loadConfig } from '../src/config';
import { translateFields } from '../src/providers/municipal/fieldMapper';
import { loadCities, parseCityFile } from '../src/providers/municipal/loadCities';
import { MunicipalProvider, resolveCity } from '../src/providers/municipal/MunicipalProvider';
import { citySchema, type CityConfig, type FieldsFormat } from '../src/providers/municipal/schema';
import { AP_EAST, AP_WEST, CENTER, mapMsg, spatMsg, startBroker, startHttp, startWs, waitFor } from './helpers/officialFakes';

const EXAMPLE = fileURLToPath(new URL('../config/cities/villaejemplo.example.json', import.meta.url));
/** Token de PRUEBA para el servidor local (no es de ningún servicio real). */
const TEST_TOKEN = 'token-de-prueba-local';

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  while (cleanup.length) await Promise.resolve(cleanup.pop()!()).catch(() => undefined);
});

function exampleCity(over: Partial<CityConfig> = {}): CityConfig {
  const r = parseCityFile(EXAMPLE);
  if (!r.ok) throw new Error(r.reason);
  return { ...r.city, ...over };
}

function tmpCities(files: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'semapp-cities-'));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), typeof content === 'string' ? content : JSON.stringify(content));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Respuesta del feed ficticio de Villaejemplo (formato por campos del ejemplo). */
function villaFeed(now: number, groups: { grupo: number; color: string; probable: number; min?: number; max?: number }[]) {
  return {
    datos: {
      generado: now,
      grupos: groups.map((g) => ({ cruce: 'C-101', grupo: g.grupo, color: g.color, fin: { probable: g.probable, min: g.min ?? g.probable, max: g.max ?? g.probable } })),
    },
  };
}

describe('JSON de ciudad: esquema validado', () => {
  it('el ejemplo ficticio es válido', () => {
    const r = parseCityFile(EXAMPLE);
    expect(r).toMatchObject({ ok: true, city: { id: 'villaejemplo', transport: { type: 'rest', pollMs: 1000 }, format: { type: 'fields' } } });
  });

  it('rechaza secretos escritos en el JSON y nombres de variable no válidos', () => {
    const base = exampleCity();
    expect(citySchema.safeParse({ ...base, auth: { type: 'bearer', tokenEnv: 'X_TOKEN', token: 'abc' } }).success).toBe(false);
    expect(citySchema.safeParse({ ...base, auth: { type: 'bearer', tokenEnv: 'minusculas' } }).success).toBe(false);
    expect(citySchema.safeParse({ ...base, password: 'abc' }).success).toBe(false);
  });

  it('exige url o urlEnv (uno), topología "feed" solo con J2735 y stateMap no vacío', () => {
    const base = exampleCity();
    expect(citySchema.safeParse({ ...base, transport: { type: 'rest', pollMs: 1000 } }).success).toBe(false);
    expect(citySchema.safeParse({ ...base, transport: { type: 'rest', url: 'https://a.example', urlEnv: 'A_URL' } }).success).toBe(false);
    expect(citySchema.safeParse({ ...base, topology: { source: 'feed' } }).success).toBe(false);
    expect(citySchema.safeParse({ ...base, format: { ...base.format, stateMap: {} } }).success).toBe(false);
  });

  it('carga la carpeta: ignora *.example.json; un archivo roto solo desactiva esa ciudad', () => {
    const good = { ...exampleCity({ id: 'buena' }), auth: { type: 'none' } };
    const dir = tmpCities({
      'buena.json': good,
      'rota.json': '{ esto no es json',
      'mala.json': { id: 'mala', name: 'Mala' },
      'otra.example.json': good,
    });
    const loads = loadCities(dir);
    expect(loads.map((l) => [l.file, l.ok])).toEqual([
      ['buena.json', true],
      ['mala.json', false],
      ['rota.json', false],
    ]);
  });

  it('falta la variable del token → ciudad desactivada, con el nombre de la variable y sin valores', () => {
    const r = resolveCity(exampleCity(), {});
    expect(r).toEqual({ ok: false, reason: 'faltan variables de entorno: VILLAEJEMPLO_SPAT_TOKEN' });
    const ok = resolveCity(exampleCity(), { VILLAEJEMPLO_SPAT_TOKEN: TEST_TOKEN });
    expect(ok.ok && ok.value.headers.authorization).toBe(`Bearer ${TEST_TOKEN}`);
  });

  it('/health lista cada ciudad: activa o desactivada con el motivo; el backend sigue', async () => {
    const dir = tmpCities({
      'buena.json': { ...exampleCity({ id: 'buena' }), auth: { type: 'none' }, transport: { type: 'rest', url: 'http://127.0.0.1:9/feed', pollMs: 60_000 } },
      'sintoken.json': exampleCity({ id: 'sintoken' }),
      'apagada.json': exampleCity({ id: 'apagada', enabled: false }),
    });
    const { app } = await buildApp(loadConfig({ APP_MODE: 'demo', MUNICIPAL_CITIES_DIR: dir }), { logger: false });
    cleanup.push(() => app.close());
    await app.ready();
    const h = (await app.inject({ method: 'GET', url: '/health' })).json();
    expect(h.providers).toEqual(['municipal:buena', 'crowd', 'mock']);
    const byName = Object.fromEntries(h.official.map((o: { name: string }) => [o.name, o]));
    expect(byName['municipal:buena']).toMatchObject({ active: true });
    expect(byName['municipal:sintoken']).toMatchObject({ active: false, reason: expect.stringContaining('VILLAEJEMPLO_SPAT_TOKEN') });
    expect(byName['municipal:apagada']).toMatchObject({ active: false, reason: expect.stringContaining('enabled: false') });
    expect(byName.dgt30).toMatchObject({ active: false });
  });
});

describe('formato por campos', () => {
  const f = exampleCity().format as FieldsFormat;

  it('traduce colores con stateMap y tiempos relativos a la hora del dato', () => {
    const now = 1_800_000_000_000;
    const [p] = translateFields(villaFeed(now - 500, [{ grupo: 2, color: 'V', probable: 12, min: 10, max: 14 }]), f, now);
    expect(p).toMatchObject({ key: 'C-101', timestamp: now - 500 });
    expect(p.groups.get(2)).toEqual({ state: 'green', likelyEndTime: now + 11_500, minEndTime: now + 9500, maxEndTime: now + 13_500 });
  });

  it('un valor de color que no está en stateMap → unknown (nunca se adivina)', () => {
    const [p] = translateFields(villaFeed(0, [{ grupo: 2, color: 'VERDE?', probable: 12 }]), f, 0);
    expect(p.groups.get(2)!.state).toBe('unknown');
  });
});

describe('MunicipalProvider con servidores locales', () => {
  it('REST (sondeo) + campos + topología inline → lectura oficial del brazo recto', async () => {
    const srv = await startHttp((req) => {
      if (req.headers.authorization !== `Bearer ${TEST_TOKEN}`) return { status: 401, body: {} };
      const now = Date.now();
      return { status: 200, body: villaFeed(now, [{ grupo: 2, color: 'R', probable: 25 }, { grupo: 3, color: 'V', probable: 8 }]) };
    });
    cleanup.push(() => srv.close());
    const city = exampleCity({ transport: { type: 'rest', url: `${srv.url}/v1/cruces`, pollMs: 250 } });
    const r = resolveCity(city, { VILLAEJEMPLO_SPAT_TOKEN: TEST_TOKEN });
    if (!r.ok) throw new Error(r.reason);
    const p = new MunicipalProvider(r.value);
    cleanup.push(() => p.stop());
    await p.start();
    const reading = await waitFor(async () => (await p.read([AP_EAST, AP_WEST])).get(AP_EAST.approachId), 5000, 'lectura REST');
    // Brazo 90° → grupo recto 2 (rojo), aunque el 3 (giro) esté en verde.
    expect(reading).toMatchObject({ state: 'red', confidence: 1 });
    expect(reading.likelyEndTime - Date.now()).toBeGreaterThan(23_000);
    expect(p.status()).toMatchObject({ name: 'municipal:villaejemplo', active: true, connected: true });
  });

  it('REST con token incorrecto: sin conexión ni datos, sin romper nada', async () => {
    const srv = await startHttp((req) => (req.headers.authorization === `Bearer ${TEST_TOKEN}` ? { status: 200, body: {} } : { status: 401, body: {} }));
    cleanup.push(() => srv.close());
    const r = resolveCity(exampleCity({ transport: { type: 'rest', url: srv.url, pollMs: 250 } }), { VILLAEJEMPLO_SPAT_TOKEN: 'otro' });
    if (!r.ok) throw new Error(r.reason);
    const p = new MunicipalProvider(r.value);
    cleanup.push(() => p.stop());
    await p.start();
    await waitFor(() => p.status().reason, 5000, 'error HTTP');
    expect(p.status()).toMatchObject({ connected: false, reason: 'HTTP 401' });
    expect((await p.read([AP_EAST])).size).toBe(0);
  });

  it('WebSocket + J2735 + topología por el propio feed (MAP); manda la suscripción al abrir', async () => {
    const ws = await startWs();
    cleanup.push(() => ws.close());
    const city = citySchema.parse({
      id: 'wsville',
      name: 'WS Ville (ficticia)',
      auth: { type: 'header', header: 'X-Api-Key', valueEnv: 'WSVILLE_KEY' },
      transport: { type: 'websocket', url: ws.url, subscribeMessage: { op: 'subscribe', canal: 'spat' } },
      format: { type: 'j2735' },
      topology: { source: 'feed' },
    });
    const r = resolveCity(city, { WSVILLE_KEY: TEST_TOKEN });
    if (!r.ok) throw new Error(r.reason);
    const p = new MunicipalProvider(r.value);
    cleanup.push(() => p.stop());
    await p.start();
    await waitFor(() => ws.received.length, 5000, 'suscripción');
    expect(ws.received[0]).toEqual({ op: 'subscribe', canal: 'spat' });
    expect(ws.headers[0]['x-api-key']).toBe(TEST_TOKEN);
    ws.broadcast(mapMsg(55, 3));
    await waitFor(() => p.status().intersections, 5000, 'MAP');
    const now = Date.now();
    ws.broadcast(spatMsg(55, now, [{ group: 2, eventState: 'permissive-clearance', min: now + 3000, max: now + 3000 }], 3));
    const reading = await waitFor(async () => (await p.read([AP_EAST])).get(AP_EAST.approachId), 5000, 'SPaT por WS');
    expect(reading.state).toBe('amber');
  });

  it('MQTT con usuario y contraseña del entorno + topología inline con id numérico (región 0)', async () => {
    const broker = await startBroker({ username: 'muni-test', password: 'muni-pass-test' });
    cleanup.push(() => broker.close());
    const city = citySchema.parse({
      id: 'mqttville',
      name: 'MQTT Ville (ficticia)',
      auth: { type: 'basic', userEnv: 'MQTTVILLE_USER', passwordEnv: 'MQTTVILLE_PASS' },
      transport: { type: 'mqtt', url: broker.url, topics: ['mqttville/spat/#'], reconnectMs: 150 },
      format: { type: 'j2735' },
      topology: { source: 'inline', intersections: [{ id: 77, lat: CENTER.lat, lon: CENTER.lon, approaches: [{ heading: 90, signalGroups: [4] }] }] },
    });
    const r = resolveCity(city, { MQTTVILLE_USER: 'muni-test', MQTTVILLE_PASS: 'muni-pass-test' });
    if (!r.ok) throw new Error(r.reason);
    const p = new MunicipalProvider(r.value);
    cleanup.push(() => p.stop());
    await p.start();
    await waitFor(() => p.status().connected, 5000, 'conexión MQTT');
    const now = Date.now();
    await broker.publish('mqttville/spat/77', spatMsg(77, now, [{ group: 4, eventState: 5, min: now + 9000, max: now + 9000 }]));
    const reading = await waitFor(async () => (await p.read([AP_EAST])).get(AP_EAST.approachId), 5000, 'SPaT por MQTT');
    expect(reading.state).toBe('green');
    // Lo municipal pasa por las mismas reglas: a los 3 s sin datos, unknown.
    const [s] = await new SignalAggregator([p]).resolve([AP_EAST], reading.lastUpdate + 3001);
    expect(s.state).toBe('unknown');
  });

  it('MQTT no admite token bearer (solo usuario/contraseña)', () => {
    const city = citySchema.parse({
      id: 'x1',
      name: 'X',
      auth: { type: 'bearer', tokenEnv: 'X_TOKEN' },
      transport: { type: 'mqtt', url: 'mqtt://127.0.0.1:1', topics: ['a'] },
      format: { type: 'j2735' },
      topology: { source: 'feed' },
    });
    expect(resolveCity(city, { X_TOKEN: 'a' })).toMatchObject({ ok: false, reason: expect.stringContaining('MQTT') });
  });
});
