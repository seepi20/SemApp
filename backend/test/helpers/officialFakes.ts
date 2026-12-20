import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { Aedes } from 'aedes';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Approach } from '../../src/providers/types';

/**
 * Servidores falsos LOCALES para las pruebas de la Fase 6: broker MQTT
 * (aedes), REST y WebSocket. Nada sale a internet y no hay credenciales reales.
 */

// ─── Cruce de prueba ─────────────────────────────────────────────────────

export const CENTER = { lat: 40.41678, lon: -3.70379 };
/** Semáforo de OSM 15 m al oeste del centro, llegando hacia el este (rumbo 90). */
export const AP_EAST: Approach = { approachId: 'osm1@90', signalId: 'osm1', lat: 40.41678, lon: -3.703967, heading: 90 };
/** Mismo semáforo, llegando desde el otro lado (rumbo 270). */
export const AP_WEST: Approach = { approachId: 'osm1@270', signalId: 'osm1', lat: 40.41678, lon: -3.703967, heading: 270 };
/** Semáforo lejos de cualquier cruce oficial. */
export const AP_FAR: Approach = { approachId: 'osm9@90', signalId: 'osm9', lat: 40.43, lon: -3.69, heading: 90 };

// ─── J2735 en JSON ───────────────────────────────────────────────────────

/** epoch ms → TimeMark (décimas de segundo dentro de la hora UTC). */
export const toTimeMark = (t: number) => Math.round((t % 3_600_000) / 100);

/** epoch ms → { moy, timeStamp } */
export function toMoy(t: number): { moy: number; timeStamp: number } {
  const y = Date.UTC(new Date(t).getUTCFullYear(), 0, 1);
  const moy = Math.floor((t - y) / 60_000);
  return { moy, timeStamp: t - y - moy * 60_000 };
}

export interface MovementSpec {
  group: number;
  eventState: number | string;
  min?: number;
  max?: number;
  likely?: number;
}

export function spatMsg(id: number, at: number, states: MovementSpec[], region = 0): unknown {
  return {
    messageId: 19,
    value: {
      intersections: [
        {
          id: { region, id },
          revision: 1,
          status: '0000000000000000',
          ...toMoy(at),
          states: states.map((s) => ({
            signalGroup: s.group,
            'state-time-speed': [
              {
                eventState: s.eventState,
                timing: {
                  ...(s.min !== undefined ? { minEndTime: toTimeMark(s.min) } : {}),
                  ...(s.max !== undefined ? { maxEndTime: toTimeMark(s.max) } : {}),
                  ...(s.likely !== undefined ? { likelyTime: toTimeMark(s.likely) } : {}),
                },
              },
            ],
          })),
        },
      ],
    },
  };
}

/**
 * MAP con un cruce en CENTER: carril de entrada desde el oeste (se circula
 * hacia el este, rumbo 90) con grupo 2 recto y 3 a la izquierda, y otro desde
 * el norte (rumbo 180) con grupo 1.
 */
export function mapMsg(id: number, region = 0): unknown {
  const lane = (laneID: number, n0: [number, number], d1: [number, number], conns: { g: number; straight: boolean }[]) => ({
    laneID,
    laneAttributes: { directionalUse: '10', sharedWith: '0000000000', laneType: { vehicle: '00000000' } },
    nodeList: { nodes: [{ delta: { 'node-XY2': { x: n0[0], y: n0[1] } } }, { delta: { 'node-XY4': { x: d1[0], y: d1[1] } } }] },
    connectsTo: conns.map((c, i) => ({
      connectingLane: { lane: 100 + laneID * 10 + i, maneuver: c.straight ? '100000000000' : '010000000000' },
      signalGroup: c.g,
    })),
  });
  return {
    messageId: 18,
    value: {
      msgIssueRevision: 1,
      intersections: [
        {
          id: { region, id },
          revision: 1,
          refPoint: { lat: Math.round(CENTER.lat * 1e7), long: Math.round(CENTER.lon * 1e7) },
          laneSet: [
            // Desde el oeste: nodo 0 a 15 m al oeste, nodo 1 30 m más al oeste.
            lane(1, [-1500, -200], [-3000, 0], [{ g: 2, straight: true }, { g: 3, straight: false }]),
            // Desde el norte: nodo 0 a 15 m al norte, nodo 1 30 m más al norte.
            lane(2, [200, 1500], [0, 3000], [{ g: 1, straight: true }]),
            // Carril de salida (egress): se ignora.
            { laneID: 3, laneAttributes: { directionalUse: '01', laneType: { vehicle: '00000000' } }, nodeList: { nodes: [{ delta: { 'node-XY2': { x: 1500, y: 200 } } }, { delta: { 'node-XY4': { x: 3000, y: 0 } } }] } },
            // Paso de peatones: se ignora.
            { laneID: 4, laneAttributes: { directionalUse: '11', laneType: { crosswalk: '0000' } }, nodeList: { nodes: [{ delta: { 'node-XY2': { x: -1000, y: 1000 } } }, { delta: { 'node-XY2': { x: 0, y: -2000 } } }] }, connectsTo: [{ connectingLane: { lane: 5 }, signalGroup: 9 }] },
          ],
        },
      ],
    },
  };
}

// ─── Utilidades ──────────────────────────────────────────────────────────

export async function waitFor<T>(fn: () => T | Promise<T>, timeoutMs = 5000, label = 'condición'): Promise<NonNullable<T>> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Tiempo agotado esperando: ${label}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

// ─── Broker MQTT ─────────────────────────────────────────────────────────

export interface FakeBroker {
  port: number;
  url: string;
  publish(topic: string, payload: unknown): Promise<void>;
  /** Cae el broker (cierra conexiones y puerto). */
  close(): Promise<void>;
  /** Vuelve a levantarlo en el mismo puerto. */
  restart(): Promise<void>;
}

export async function startBroker(auth?: { username: string; password: string }): Promise<FakeBroker> {
  let broker: Aedes;
  let server: net.Server;
  const sockets = new Set<net.Socket>();
  let port = 0;
  const up = async () => {
    broker = await Aedes.createBroker({
      authenticate: (_client, username, password, cb) => {
        if (!auth) return cb(null, true);
        cb(null, username === auth.username && password?.toString() === auth.password);
      },
    });
    server = net.createServer((s) => {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
      broker.handle(s);
    });
    await new Promise<void>((res) => server.listen(port, '127.0.0.1', () => res()));
    port = (server.address() as AddressInfo).port;
  };
  await up();
  return {
    get port() {
      return port;
    },
    get url() {
      return `mqtt://127.0.0.1:${port}`;
    },
    publish: (topic, payload) =>
      new Promise((res, rej) =>
        broker.publish({ cmd: 'publish', topic, payload: Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload)), qos: 0, retain: false, dup: false }, (err) =>
          err ? rej(err) : res(),
        ),
      ),
    close: async () => {
      for (const s of sockets) s.destroy();
      await new Promise<void>((res) => broker.close(() => res()));
      await new Promise<void>((res) => server.close(() => res()));
    },
    restart: up,
  };
}

// ─── REST ────────────────────────────────────────────────────────────────

export interface FakeHttp {
  url: string;
  close(): Promise<void>;
}

export async function startHttp(handler: (req: http.IncomingMessage) => { status: number; body: unknown } | Promise<{ status: number; body: unknown }>): Promise<FakeHttp> {
  const server = http.createServer(async (req, res) => {
    const r = await handler(req);
    res.writeHead(r.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(r.body));
  });
  await new Promise<void>((res) => server.listen(0, '127.0.0.1', () => res()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((res) => {
        server.closeAllConnections();
        server.close(() => res());
      }),
  };
}

// ─── WebSocket ───────────────────────────────────────────────────────────

export interface FakeWs {
  url: string;
  clients: Set<WebSocket>;
  received: unknown[];
  headers: http.IncomingHttpHeaders[];
  broadcast(msg: unknown): void;
  close(): Promise<void>;
}

export async function startWs(): Promise<FakeWs> {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((res) => wss.on('listening', () => res()));
  const received: unknown[] = [];
  const headers: http.IncomingHttpHeaders[] = [];
  wss.on('connection', (ws, req) => {
    headers.push(req.headers);
    ws.on('message', (d) => received.push(JSON.parse(d.toString())));
  });
  const { port } = wss.address() as AddressInfo;
  return {
    url: `ws://127.0.0.1:${port}`,
    clients: wss.clients,
    received,
    headers,
    broadcast: (msg) => {
      for (const c of wss.clients) c.send(JSON.stringify(msg));
    },
    close: () =>
      new Promise((res) => {
        for (const c of wss.clients) c.terminate();
        wss.close(() => res());
      }),
  };
}
