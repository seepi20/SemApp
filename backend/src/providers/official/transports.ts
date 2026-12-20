import { connect, type MqttClient } from 'mqtt';
import WebSocket from 'ws';
import { httpJson } from './http';

/** Lo que recibe el proveedor de cualquier transporte. */
export interface TransportHandlers {
  /** Un mensaje ya parseado (JSON). Los que no son JSON van a onBadMessage. */
  onMessage(payload: unknown, topic: string | null): void;
  onBadMessage(err: string): void;
  onConnection(connected: boolean, err?: string): void;
}

export interface Transport {
  start(h: TransportHandlers): void;
  stop(): Promise<void>;
}

function parse(buf: Buffer | string, h: TransportHandlers, topic: string | null): void {
  let v: unknown;
  try {
    v = JSON.parse(typeof buf === 'string' ? buf : buf.toString('utf8'));
  } catch {
    // Binario (UPER/ASN.1) u otro formato: no soportado, se cuenta y se ignora.
    h.onBadMessage('mensaje no JSON');
    return;
  }
  h.onMessage(v, topic);
}

// ─── MQTT ────────────────────────────────────────────────────────────────

export interface MqttOptions {
  url: string;
  topics: string[];
  username?: string;
  password?: string;
  clientId?: string;
  /** false = sesión persistente (como el consumidor de ejemplo de DGT 3.0). */
  clean?: boolean;
  reconnectMs?: number;
  connectTimeoutMs?: number;
}

/** Cliente MQTT con reconexión automática; se vuelve a suscribir en cada conexión. */
export class MqttTransport implements Transport {
  private client: MqttClient | null = null;

  constructor(private readonly o: MqttOptions) {}

  start(h: TransportHandlers): void {
    if (this.client) return;
    const c = connect(this.o.url, {
      username: this.o.username,
      password: this.o.password,
      clientId: this.o.clientId ?? `semapp_${Math.random().toString(16).slice(2, 10)}`,
      clean: this.o.clean ?? true,
      reconnectPeriod: this.o.reconnectMs ?? 5000,
      connectTimeout: this.o.connectTimeoutMs ?? 10_000,
      // Pide el modo estricto de TLS: nunca se acepta un certificado no válido.
      rejectUnauthorized: true,
    });
    this.client = c;
    c.on('connect', () => {
      c.subscribe(this.o.topics, { qos: 0 }, (err) => {
        if (err) h.onConnection(false, `suscripción rechazada: ${err.message}`);
        else h.onConnection(true);
      });
    });
    c.on('message', (topic, payload) => parse(payload, h, topic));
    c.on('close', () => h.onConnection(false));
    c.on('error', (err) => h.onConnection(false, err.message));
  }

  async stop(): Promise<void> {
    const c = this.client;
    this.client = null;
    if (c) await c.endAsync(true).catch(() => undefined);
  }
}

// ─── REST (sondeo) ───────────────────────────────────────────────────────

export interface RestPollOptions {
  url: string;
  headers?: () => Record<string, string>;
  pollMs: number;
  timeoutMs?: number;
}

/** Pide el feed cada `pollMs`. Si falla, espera más (hasta 30 s) y lo vuelve a intentar. */
export class RestPollTransport implements Transport {
  private timer: NodeJS.Timeout | null = null;
  private stopped = true;
  private failures = 0;

  constructor(private readonly o: RestPollOptions) {}

  start(h: TransportHandlers): void {
    if (!this.stopped) return;
    this.stopped = false;
    const loop = async () => {
      if (this.stopped) return;
      try {
        const r = await httpJson(this.o.url, { headers: this.o.headers?.(), timeoutMs: this.o.timeoutMs ?? Math.max(1000, this.o.pollMs) });
        if (this.stopped) return;
        if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
        this.failures = 0;
        h.onConnection(true);
        h.onMessage(r.json, null);
      } catch (e) {
        if (this.stopped) return;
        this.failures++;
        h.onConnection(false, (e as Error).message);
      }
      const wait = this.failures === 0 ? this.o.pollMs : Math.min(30_000, this.o.pollMs * 2 ** Math.min(this.failures, 5));
      this.timer = setTimeout(() => void loop(), wait);
    };
    void loop();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

// ─── WebSocket ───────────────────────────────────────────────────────────

export interface WsOptions {
  url: string;
  headers?: () => Record<string, string>;
  /** Mensaje que se manda al abrir (p. ej. la suscripción que pida el ayuntamiento). */
  subscribeMessage?: unknown;
  reconnectMs?: number;
}

/** Cliente WebSocket con reconexión (espera creciente hasta 30 s). */
export class WsTransport implements Transport {
  private ws: WebSocket | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopped = true;
  private failures = 0;

  constructor(private readonly o: WsOptions) {}

  start(h: TransportHandlers): void {
    if (!this.stopped) return;
    this.stopped = false;
    const base = this.o.reconnectMs ?? 2000;
    const open = () => {
      if (this.stopped) return;
      const ws = new WebSocket(this.o.url, { headers: this.o.headers?.(), handshakeTimeout: 10_000 });
      this.ws = ws;
      ws.on('open', () => {
        this.failures = 0;
        if (this.o.subscribeMessage !== undefined) ws.send(JSON.stringify(this.o.subscribeMessage));
        h.onConnection(true);
      });
      ws.on('message', (data, isBinary) => {
        if (isBinary) return h.onBadMessage('mensaje binario');
        parse(Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer), h, null);
      });
      ws.on('error', (err) => h.onConnection(false, err.message));
      ws.on('close', () => {
        if (this.ws === ws) this.ws = null;
        if (this.stopped) return;
        h.onConnection(false);
        this.failures++;
        this.timer = setTimeout(open, Math.min(30_000, base * 2 ** Math.min(this.failures - 1, 5)));
      });
    };
    open();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) ws.terminate();
  }
}
