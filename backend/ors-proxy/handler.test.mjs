// node --test   (Node 22, sin dependencias)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configFromEnv, createHandler, RateLimiter } from './handler.mjs';

const ORIGIN = 'https://usuario.github.io';
const A = [-3.7038, 40.4168];
const B = [-3.6921, 40.4138];

function setup(overrides = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response('{"type":"FeatureCollection","features":[]}', { status: 200 });
  };
  const handle = createHandler({ apiKey: 'SECRETA', allowedOrigins: [ORIGIN], fetchImpl, ...overrides });
  return { handle, calls };
}

const post = (body, origin = ORIGIN) =>
  new Request('http://x/route', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

test('reenvía a ORS con la clave y en español', async () => {
  const { handle, calls } = setup();
  const res = await handle(post({ coordinates: [A, B] }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.match(calls[0].url, /driving-car\/geojson$/);
  assert.equal(calls[0].init.headers.Authorization, 'SECRETA');
  const sent = JSON.parse(calls[0].init.body);
  assert.deepEqual(sent, { coordinates: [A, B], language: 'es', instructions: true, units: 'm' });
});

test('la clave nunca vuelve al cliente', async () => {
  const { handle } = setup();
  const res = await handle(post({ coordinates: [A, B] }));
  assert.ok(!(await res.text()).includes('SECRETA'));
});

test('rechaza otros orígenes web', async () => {
  const { handle, calls } = setup();
  const res = await handle(post({ coordinates: [A, B] }, 'https://malo.example'));
  assert.equal(res.status, 403);
  assert.equal(calls.length, 0);
});

test('preflight CORS', async () => {
  const { handle } = setup();
  const res = await handle(new Request('http://x/route', { method: 'OPTIONS', headers: { Origin: ORIGIN } }));
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('Access-Control-Allow-Methods'), 'POST, OPTIONS');
});

test('valida el cuerpo', async () => {
  const { handle, calls } = setup();
  assert.equal((await handle(post('no json'))).status, 400);
  assert.equal((await handle(post({ coordinates: [A] }))).status, 400);
  assert.equal((await handle(post({ coordinates: [A, B, A] }))).status, 400);
  assert.equal((await handle(post({ coordinates: [A, [500, 0]] }))).status, 400);
  assert.equal((await handle(post('x'.repeat(3000)))).status, 413);
  assert.equal(calls.length, 0);
});

test('distancia máxima', async () => {
  const { handle } = setup({ maxKm: 100 });
  const res = await handle(post({ coordinates: [A, [2.17, 41.38]] }));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'too_far');
});

test('límite por IP', async () => {
  const { handle } = setup({ perMinute: 2 });
  assert.equal((await handle(post({ coordinates: [A, B] }), '1.1.1.1')).status, 200);
  assert.equal((await handle(post({ coordinates: [A, B] }), '1.1.1.1')).status, 200);
  assert.equal((await handle(post({ coordinates: [A, B] }), '1.1.1.1')).status, 429);
  assert.equal((await handle(post({ coordinates: [A, B] }), '2.2.2.2')).status, 200);
});

test('ventana deslizante', () => {
  let t = 0;
  const rl = new RateLimiter(1, 1000, () => t);
  assert.ok(rl.allow('k'));
  assert.ok(!rl.allow('k'));
  t = 1001;
  assert.ok(rl.allow('k'));
});

test('errores de ORS: sin ruta → 404, cupo → 429', async () => {
  for (const [up, expected] of [[404, 404], [429, 429], [500, 502]]) {
    const handle = createHandler({
      apiKey: 'k',
      allowedOrigins: [ORIGIN],
      fetchImpl: async () => new Response('{"error":{"code":2010}}', { status: up }),
    });
    assert.equal((await handle(post({ coordinates: [A, B] }))).status, expected);
  }
});

test('health y configuración desde el entorno', async () => {
  const { handle } = setup();
  assert.equal((await handle(new Request('http://x/health'))).status, 200);
  const cfg = configFromEnv({ ORS_API_KEY: 'k', ALLOWED_ORIGINS: 'https://a.io/, http://localhost:8794', PER_DAY: '10' });
  assert.deepEqual(cfg.allowedOrigins, ['https://a.io', 'http://localhost:8794']);
  assert.equal(cfg.perDay, 10);
});
