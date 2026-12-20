import { create } from 'zustand';
import {
  CLOCK_RESYNC_MS,
  ClockSync,
  PROTOCOL_VERSION,
  type ClientMsg,
  type ServerMsg,
  type SignalApproachState,
  type SubscribeSignal,
} from '@semapp/shared';

/**
 * Estado vivo de los semáforos (Fase 4). Store aparte del de la ruta: el mapa
 * no se suscribe a él, así que ni los mensajes ni la cuenta atrás lo re-renderizan.
 */
export interface LiveSignalsState {
  connection: 'off' | 'connecting' | 'open' | 'closed';
  /** Por id de semáforo (el de OSM que usa la app). Vacío = todo 'unknown'. */
  states: Record<string, SignalApproachState>;
  /** true cuando ya hay desfase de reloj medido (sin él no hay cuenta atrás). */
  clockSynced: boolean;
  /** 'development' | 'demo' | 'production', según el servidor. */
  mode: string | null;
}

export const useLiveSignals = create<LiveSignalsState>(() => ({
  connection: 'off',
  states: {},
  clockSynced: false,
  mode: null,
}));

export const serverClock = new ClockSync();
/** Hora del servidor ahora. Todas las cuentas atrás salen de aquí. */
export const serverNow = (): number => serverClock.now(Date.now());

type WsLike = {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
};

export interface SocketDeps {
  createSocket: (url: string) => WsLike;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (h: unknown) => void;
  now: () => number;
}

const OPEN = 1;
const defaultDeps = (): SocketDeps => ({
  createSocket: (url) => new WebSocket(url) as unknown as WsLike,
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
});

/**
 * Cliente del WebSocket de semáforos:
 * - al conectar: hello + ráfaga de 5 pings para medir el desfase de reloj;
 *   después un ping cada 30 s;
 * - se suscribe solo a la ventana de 2-3 km que el coche tiene por delante;
 * - si se corta: todo pasa a 'unknown' al instante y reintenta (1 s … 15 s).
 */
export class LiveSignalsClient {
  private ws: WsLike | null = null;
  private url = '';
  private stopped = true;
  private retry = 0;
  private timers = new Set<unknown>();
  private pingId = 0;
  private pending = new Map<number, number>();
  private window: { position: { lat: number; lon: number }; signals: SubscribeSignal[] } | null = null;
  private windowKey = '';

  constructor(
    private readonly clock: ClockSync = serverClock,
    private readonly deps: SocketDeps = defaultDeps(),
  ) {}

  start(url: string): void {
    if (!url) return;
    if (!this.stopped && this.url === url) return;
    this.stop();
    this.url = url;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers) this.deps.clearTimeout(t);
    this.timers.clear();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
    this.window = null;
    this.windowKey = '';
    this.pending.clear();
    useLiveSignals.setState({ connection: 'off', states: {} });
  }

  /** Cambia la ventana suscrita. Solo envía si cambia el conjunto de semáforos. */
  setWindow(position: { lat: number; lon: number }, signals: SubscribeSignal[]): void {
    const key = signals.map((s) => `${s.id}@${Math.round(s.approachHeading / 15)}`).join(',');
    this.window = { position, signals };
    if (key === this.windowKey) return;
    this.windowKey = key;
    // Los que salen de la ventana dejan de tener estado.
    const keep = new Set(signals.map((s) => s.id));
    const cur = useLiveSignals.getState().states;
    if (Object.keys(cur).some((id) => !keep.has(id))) {
      useLiveSignals.setState({ states: Object.fromEntries(Object.entries(cur).filter(([id]) => keep.has(id))) });
    }
    this.sendWindow();
  }

  private sendWindow(): void {
    if (!this.window) return;
    if (this.window.signals.length === 0) this.send({ type: 'unsubscribe' });
    else this.send({ type: 'subscribe', position: this.window.position, signals: this.window.signals });
  }

  private send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === OPEN) this.ws.send(JSON.stringify(msg));
  }

  private later(fn: () => void, ms: number): void {
    const h = this.deps.setTimeout(() => {
      this.timers.delete(h);
      fn();
    }, ms);
    this.timers.add(h);
  }

  private ping(): void {
    const id = ++this.pingId;
    const t0 = this.deps.now();
    this.pending.set(id, t0);
    if (this.pending.size > 20) this.pending.delete(this.pending.keys().next().value as number);
    this.send({ type: 'ping', id, t0 });
  }

  private connect(): void {
    useLiveSignals.setState({ connection: 'connecting' });
    let ws: WsLike;
    try {
      ws = this.deps.createSocket(this.url);
    } catch {
      this.onDisconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      useLiveSignals.setState({ connection: 'open' });
      this.send({ type: 'hello', protocol: PROTOCOL_VERSION, app: 'semapp' });
      for (let i = 0; i < 5; i++) this.later(() => this.ping(), i * 200);
      const resync = () => {
        this.ping();
        this.later(resync, CLOCK_RESYNC_MS);
      };
      this.later(resync, CLOCK_RESYNC_MS);
      this.sendWindow();
    };
    ws.onmessage = (ev) => this.onMessage(ev.data);
    ws.onerror = () => undefined;
    ws.onclose = () => {
      if (this.ws === ws) this.onDisconnect();
    };
  }

  private onDisconnect(): void {
    this.ws = null;
    for (const t of this.timers) this.deps.clearTimeout(t);
    this.timers.clear();
    this.pending.clear();
    // Sin conexión no hay dato fiable: todo a 'unknown' ya, sin esperar a que caduque.
    useLiveSignals.setState({ connection: 'closed', states: {} });
    if (this.stopped) return;
    const delay = Math.min(15_000, 1000 * 2 ** this.retry);
    this.retry++;
    this.later(() => this.connect(), delay);
  }

  onMessage(data: unknown): void {
    if (typeof data !== 'string') return;
    let msg: ServerMsg;
    try {
      msg = JSON.parse(data) as ServerMsg;
    } catch {
      return;
    }
    switch (msg.type) {
      case 'welcome':
        useLiveSignals.setState({ mode: msg.mode });
        return;
      case 'pong': {
        const t0 = this.pending.get(msg.id);
        if (t0 === undefined || t0 !== msg.t0) return;
        this.pending.delete(msg.id);
        if (this.clock.add(t0, msg.t1, msg.t2, this.deps.now()) && !useLiveSignals.getState().clockSynced) {
          useLiveSignals.setState({ clockSynced: true });
        }
        return;
      }
      case 'signals': {
        const wanted = new Set(this.window?.signals.map((s) => s.id) ?? []);
        const states: Record<string, SignalApproachState> = {};
        for (const s of msg.signals) if (wanted.has(s.id)) states[s.id] = s;
        useLiveSignals.setState({ states });
        return;
      }
      default:
        return;
    }
  }
}

export const liveSignals = new LiveSignalsClient();
