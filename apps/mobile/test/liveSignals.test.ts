import { ClockSync, signalDisplay, type SignalApproachState } from '@semapp/shared';
import { makeRouteLine, type LngLat } from '../src/lib/geo';
import { LiveSignalsClient, useLiveSignals, type SocketDeps } from '../src/features/sync/liveSignals';
import { approachHeadingAt, signalWindow } from '../src/features/signals/window';
import type { RouteSignal } from '../src/features/signals/onRoute';

class FakeWs {
  readyState = 0;
  sent: any[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send(d: string) {
    this.sent.push(JSON.parse(d));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  push(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
}

function harness() {
  let local = 1_000_000;
  const sockets: FakeWs[] = [];
  const timers: { at: number; fn: () => void; h: number }[] = [];
  let seq = 0;
  const deps: SocketDeps = {
    createSocket: () => {
      const ws = new FakeWs();
      sockets.push(ws);
      return ws;
    },
    setTimeout: (fn, ms) => {
      const h = ++seq;
      timers.push({ at: local + ms, fn, h });
      return h;
    },
    clearTimeout: (h) => {
      const i = timers.findIndex((t) => t.h === h);
      if (i >= 0) timers.splice(i, 1);
    },
    now: () => local,
  };
  const advance = (ms: number) => {
    const end = local + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift();
      local = t.at;
      t.fn();
    }
    local = end;
  };
  const clock = new ClockSync();
  const client = new LiveSignalsClient(clock, deps);
  return { client, clock, sockets, advance, now: () => local };
}

const SERVER_AHEAD = 7000; // el reloj del servidor va 7 s por delante del móvil

function state(id: string, serverNow: number, p: Partial<SignalApproachState> = {}): SignalApproachState {
  return {
    id,
    approachId: `${id}@90`,
    lat: 36.72,
    lon: -4.42,
    approachHeading: 90,
    state: 'red',
    minEndTime: serverNow + 10_000,
    maxEndTime: serverNow + 10_000,
    likelyEndTime: serverNow + 10_000,
    confidence: 0.95,
    source: 'mock',
    lastUpdate: serverNow,
    ...p,
  };
}

beforeEach(() => useLiveSignals.setState({ connection: 'off', states: {}, clockSynced: false, mode: null }));

describe('cliente WebSocket de semáforos', () => {
  it('al conectar saluda, mide el desfase de reloj con pings y se suscribe a la ventana', () => {
    const { client, clock, sockets, advance, now } = harness();
    client.start('ws://x/ws');
    client.setWindow({ lat: 36.72, lon: -4.42 }, [{ id: 'a', lat: 36.72, lon: -4.42, approachHeading: 90 }]);
    const ws = sockets[0];
    ws.open();
    expect(ws.sent[0]).toMatchObject({ type: 'hello', protocol: 1 });
    expect(ws.sent.find((m) => m.type === 'subscribe')).toMatchObject({ signals: [{ id: 'a' }] });
    advance(0);
    // el servidor responde a cada ping con 20 ms de ida y 20 de vuelta
    for (let k = 0; k < 5; k++) {
      const p = ws.sent.filter((m) => m.type === 'ping').at(-1);
      advance(40);
      ws.push({ type: 'pong', id: p.id, t0: p.t0, t1: p.t0 + 20 + SERVER_AHEAD, t2: p.t0 + 20 + SERVER_AHEAD });
      advance(160);
    }
    expect(ws.sent.filter((m) => m.type === 'ping')).toHaveLength(5);
    expect(useLiveSignals.getState().clockSynced).toBe(true);
    expect(clock.offset).toBe(SERVER_AHEAD);
    expect(clock.rtt).toBe(40);
    expect(clock.now(now())).toBe(now() + SERVER_AHEAD);
  });

  it('re-sincroniza el reloj cada 30 s', () => {
    const { client, sockets, advance } = harness();
    client.start('ws://x/ws');
    sockets[0].open();
    advance(1000);
    const before = sockets[0].sent.filter((m) => m.type === 'ping').length;
    advance(30_000);
    expect(sockets[0].sent.filter((m) => m.type === 'ping').length).toBe(before + 1);
  });

  it('guarda el estado que llega y la cuenta atrás usa la hora del servidor', () => {
    const { client, clock, sockets, now } = harness();
    client.start('ws://x/ws');
    client.setWindow({ lat: 36.72, lon: -4.42 }, [{ id: 'a', lat: 36.72, lon: -4.42, approachHeading: 90 }]);
    sockets[0].open();
    clock.add(now(), now() + SERVER_AHEAD, now() + SERVER_AHEAD, now());
    const srv = now() + SERVER_AHEAD;
    sockets[0].push({ type: 'signals', serverTime: srv, signals: [state('a', srv), state('ajeno', srv)] });
    const s = useLiveSignals.getState().states;
    expect(Object.keys(s)).toEqual(['a']); // solo los de su ventana
    expect(signalDisplay(s.a, clock.now(now()))).toMatchObject({ kind: 'known', seconds: 10, text: '10' });
    // con la hora LOCAL (7 s de desfase) saldría mal: por eso se usa siempre la del servidor
    expect(signalDisplay(s.a, now())).not.toMatchObject({ seconds: 10 });
  });

  it('si se corta la conexión todo pasa a unknown al instante y reintenta, re-suscribiéndose', () => {
    const { client, sockets, advance, now } = harness();
    client.start('ws://x/ws');
    client.setWindow({ lat: 36.72, lon: -4.42 }, [{ id: 'a', lat: 36.72, lon: -4.42, approachHeading: 90 }]);
    sockets[0].open();
    sockets[0].push({ type: 'signals', serverTime: now(), signals: [state('a', now())] });
    expect(useLiveSignals.getState().states.a).toBeDefined();
    sockets[0].drop();
    expect(useLiveSignals.getState()).toMatchObject({ connection: 'closed', states: {} });
    advance(999);
    expect(sockets).toHaveLength(1);
    advance(1);
    expect(sockets).toHaveLength(2);
    sockets[1].open();
    expect(sockets[1].sent.find((m) => m.type === 'subscribe')).toMatchObject({ signals: [{ id: 'a' }] });
  });

  it('reintentos cada vez más espaciados (máx. 15 s)', () => {
    const { client, sockets, advance } = harness();
    client.start('ws://x/ws');
    for (const wait of [1000, 2000, 4000, 8000, 15_000, 15_000]) {
      sockets[sockets.length - 1].drop();
      const n = sockets.length;
      advance(wait - 1);
      expect(sockets).toHaveLength(n);
      advance(1);
      expect(sockets).toHaveLength(n + 1);
    }
  });

  it('solo re-envía la suscripción si cambia el conjunto de semáforos', () => {
    const { client, sockets } = harness();
    client.start('ws://x/ws');
    sockets[0].open();
    const sig = { id: 'a', lat: 36.72, lon: -4.42, approachHeading: 90 };
    client.setWindow({ lat: 36.72, lon: -4.42 }, [sig]);
    client.setWindow({ lat: 36.7201, lon: -4.42 }, [sig]);
    client.setWindow({ lat: 36.7202, lon: -4.42 }, [sig, { ...sig, id: 'b' }]);
    client.setWindow({ lat: 36.7203, lon: -4.42 }, []);
    expect(sockets[0].sent.filter((m) => m.type === 'subscribe')).toHaveLength(2);
    expect(sockets[0].sent.at(-1)).toEqual({ type: 'unsubscribe' });
  });

  it('stop: sin backend todo queda en unknown y no reconecta', () => {
    const { client, sockets, advance, now } = harness();
    client.start('ws://x/ws');
    client.setWindow({ lat: 36.72, lon: -4.42 }, [{ id: 'a', lat: 36.72, lon: -4.42, approachHeading: 90 }]);
    sockets[0].open();
    sockets[0].push({ type: 'signals', serverTime: now(), signals: [state('a', now())] });
    client.stop();
    expect(useLiveSignals.getState()).toMatchObject({ connection: 'off', states: {} });
    advance(60_000);
    expect(sockets).toHaveLength(1);
  });

  it('ignora pongs que no ha pedido y mensajes basura', () => {
    const { client, clock, sockets } = harness();
    client.start('ws://x/ws');
    sockets[0].open();
    sockets[0].push({ type: 'pong', id: 999, t0: 1, t1: 5, t2: 5 });
    client.onMessage('{roto');
    client.onMessage(42);
    expect(clock.synced).toBe(false);
  });
});

describe('ventana de 2,5 km por delante', () => {
  // Ruta recta hacia el este (~3,6 km) y otra que gira al norte.
  const east = makeRouteLine([
    [-4.44, 36.72],
    [-4.40, 36.72],
  ] as LngLat[]);
  const sig = (id: number, along: number): RouteSignal => ({ id, nodeIds: [id], along, coord: [-4.44 + along / 89_000, 36.72] });

  it('solo los próximos 2,5 km y los que aún no han quedado atrás', () => {
    const list = [sig(1, 100), sig(2, 480), sig(3, 1500), sig(4, 2900), sig(5, 3400)];
    expect(signalWindow(list, east, 490).map((s) => s.id)).toEqual(['2', '3', '4']);
    expect(signalWindow(list, east, 700).map((s) => s.id)).toEqual(['3', '4']);
    expect(signalWindow(list, east, 0).map((s) => s.id)).toEqual(['1', '2', '3']);
  });

  it('cada semáforo con el rumbo por el que se llega', () => {
    expect(approachHeadingAt(east, 500)).toBeCloseTo(90, 0);
    const turn = makeRouteLine([
      [-4.42, 36.72],
      [-4.41, 36.72],
      [-4.41, 36.73],
    ] as LngLat[]);
    const corner = turn.cum[1];
    expect(approachHeadingAt(turn, corner - 50)).toBeCloseTo(90, 0); // antes de girar: hacia el este
    expect(approachHeadingAt(turn, corner + 200)).toBeCloseTo(0, 0); // ya en la calle norte
    const w = signalWindow([{ id: 77, nodeIds: [77], along: corner + 200, coord: [-4.41, 36.7218] }], turn, corner);
    expect(w[0]).toMatchObject({ id: '77', approachHeading: 0, lat: 36.7218, lon: -4.41 });
  });

  it('como mucho 40', () => {
    const many = Array.from({ length: 60 }, (_, i) => sig(i + 1, 10 + i * 30));
    expect(signalWindow(many, east, 0)).toHaveLength(40);
  });
});
