import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ServerMsg, SignalsMsg, SubscribeSignal } from '@semapp/shared';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { MemoryCatalog } from '../src/store/catalog';
import { filterWindow } from '../src/ws/session';

// Alameda Principal, Málaga
const POS = { lat: 36.7182, lon: -4.4241 };
const near = (id: string, dLat: number, heading = 90): SubscribeSignal => ({ id, lat: POS.lat + dLat, lon: POS.lon, approachHeading: heading });

describe('ventana de suscripción', () => {
  it('solo acepta semáforos a ≤ 3 km de la posición', () => {
    const r = filterWindow({
      type: 'subscribe',
      position: POS,
      signals: [near('a', 0.001), near('b', 0.02), near('lejos', 0.03)], // ~110 m, ~2,2 km, ~3,3 km
    });
    expect(r.accepted.map((s) => s.id)).toEqual(['a', 'b']);
    expect(r.rejected).toEqual(['lejos']);
  });

  it('como mucho 40 y sin repetir', () => {
    const many = Array.from({ length: 50 }, (_, i) => near(`s${i}`, 0.0001 * i));
    const r = filterWindow({ type: 'subscribe', position: POS, signals: [...many, near('s0', 0)] });
    expect(r.accepted).toHaveLength(40);
    expect(r.rejected).toHaveLength(10);
  });
});

describe('catálogo: aproximaciones', () => {
  it('el mismo semáforo por el este y por el oeste son dos aproximaciones; rumbos parecidos, la misma', async () => {
    const c = new MemoryCatalog();
    const [e1] = await c.resolveApproaches([near('x', 0, 90)]);
    const [e2] = await c.resolveApproaches([near('x', 0, 110)]);
    const [w] = await c.resolveApproaches([near('x', 0, 270)]);
    expect(e2.approachId).toBe(e1.approachId);
    expect(w.approachId).not.toBe(e1.approachId);
  });
});

describe('WebSocket /ws', () => {
  let url = '';
  let close: () => Promise<void>;

  beforeAll(async () => {
    const { app } = await buildApp(loadConfig({ APP_MODE: 'development', PORT: '0', HOST: '127.0.0.1' }), { logger: false });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    if (!addr || typeof addr === 'string') throw new Error('sin puerto');
    url = `ws://127.0.0.1:${addr.port}/ws`;
    close = () => app.close();
  });
  afterAll(async () => close());

  function connect(): Promise<{ ws: WebSocket; next: (type: ServerMsg['type'], ms?: number) => Promise<ServerMsg> }> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const queue: ServerMsg[] = [];
      const waiters: { type: string; res: (m: ServerMsg) => void }[] = [];
      ws.on('message', (d) => {
        const m = JSON.parse(String(d)) as ServerMsg;
        const i = waiters.findIndex((w) => w.type === m.type);
        if (i >= 0) waiters.splice(i, 1)[0].res(m);
        else queue.push(m);
      });
      const next = (type: ServerMsg['type'], ms = 3000) =>
        new Promise<ServerMsg>((res, rej) => {
          const i = queue.findIndex((m) => m.type === type);
          if (i >= 0) return res(queue.splice(i, 1)[0]);
          const t = setTimeout(() => rej(new Error(`sin ${type}`)), ms);
          waiters.push({ type, res: (m) => (clearTimeout(t), res(m)) });
        });
      ws.on('open', () => resolve({ ws, next }));
      ws.on('error', reject);
    });
  }

  it('saluda con la hora del servidor y responde al ping para sincronizar el reloj', async () => {
    const { ws, next } = await connect();
    const welcome = await next('welcome');
    expect(welcome).toMatchObject({ type: 'welcome', protocol: 1, mode: 'development', providers: ['crowd', 'mock'] });
    const t0 = Date.now();
    ws.send(JSON.stringify({ type: 'ping', id: 7, t0 }));
    const pong = await next('pong');
    expect(pong).toMatchObject({ type: 'pong', id: 7, t0 });
    if (pong.type === 'pong') {
      expect(pong.t2).toBeGreaterThanOrEqual(pong.t1);
      expect(Math.abs(pong.t1 - t0)).toBeLessThan(2000);
    }
    ws.close();
  });

  it('suscribe su ventana y recibe el estado de esos semáforos, con hora del servidor', async () => {
    const { ws, next } = await connect();
    ws.send(JSON.stringify({ type: 'subscribe', position: POS, signals: [near('101', 0.001, 0), near('102', 0.002, 90), near('far', 0.05)] }));
    const msg = (await next('signals')) as SignalsMsg;
    expect(msg.signals.map((s) => s.id).sort()).toEqual(['101', '102']);
    expect(msg.rejected).toEqual(['far']);
    for (const s of msg.signals) {
      expect(['green', 'amber', 'red', 'unknown']).toContain(s.state);
      expect(s.source).toBe('mock');
      if (s.state !== 'unknown') expect(s.likelyEndTime!).toBeGreaterThan(msg.serverTime);
      else expect(s.likelyEndTime).toBeNull();
    }
    // y siguen llegando (≤ 1 s) para que el dato no caduque
    const again = (await next('signals', 2500)) as SignalsMsg;
    expect(again.serverTime).toBeGreaterThan(msg.serverTime);
    ws.close();
  });

  it('mensaje no válido → error, sin cerrar', async () => {
    const { ws, next } = await connect();
    ws.send('{no es json');
    expect(await next('error')).toMatchObject({ code: 'bad_message' });
    ws.send(JSON.stringify({ type: 'subscribe', position: { lat: 999, lon: 0 }, signals: [] }));
    expect(await next('error')).toMatchObject({ code: 'bad_message' });
    ws.send(JSON.stringify({ type: 'ping', id: 1, t0: 1 }));
    expect(await next('pong')).toMatchObject({ id: 1 });
    ws.close();
  });

  it('/health dice qué almacenamiento usa (memoria sin Docker)', async () => {
    const res = await fetch(url.replace('ws://', 'http://').replace('/ws', '/health'));
    expect(await res.json()).toMatchObject({ ok: true, storage: { catalog: 'memory', cache: 'memory' }, providers: ['crowd', 'mock'] });
  });
});
