import {
  distanceMeters,
  MAX_SIGNALS_PER_SUBSCRIPTION,
  MAX_WINDOW_M,
  PROTOCOL_VERSION,
  type ServerMsg,
  type SubscribeMsg,
  type SubscribeSignal,
} from '@semapp/shared';
import type { AppMode } from '../config';
import type { Approach } from '../providers/types';
import type { SignalCatalog } from '../store/catalog';
import { parseClientMsg } from './protocol';

export interface SessionDeps {
  catalog: SignalCatalog;
  send: (msg: ServerMsg) => void;
  now: () => number;
  mode: AppMode;
  providers: string[];
  /** Se llama tras cambiar la suscripción, para empujar el estado enseguida. */
  onSubscribed?: (s: ClientSession) => void;
}

/**
 * Recorta la ventana pedida: solo semáforos a ≤ 3 km (línea recta) de la
 * posición, sin repetir, y como mucho 40. La línea recta nunca es mayor que la
 * distancia por la ruta, así que una ventana honesta de 2-3 km siempre cabe.
 */
export function filterWindow(msg: SubscribeMsg): { accepted: SubscribeSignal[]; rejected: string[] } {
  const accepted: SubscribeSignal[] = [];
  const rejected: string[] = [];
  const seen = new Set<string>();
  for (const s of msg.signals) {
    const key = `${s.id}@${Math.round(s.approachHeading)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (distanceMeters(msg.position, s) > MAX_WINDOW_M || accepted.length >= MAX_SIGNALS_PER_SUBSCRIPTION) {
      rejected.push(s.id);
    } else accepted.push(s);
  }
  return { accepted, rejected };
}

/** Una conexión WebSocket. Sin E/S propia: recibe texto y emite mensajes. */
export class ClientSession {
  approaches: Approach[] = [];
  rejected: string[] = [];
  /** Lo último enviado por aproximación (color|fin probable), para empujar solo si cambia. */
  lastSentKey = '';
  lastSentAt = 0;
  private subscribeSeq = 0;

  constructor(private readonly deps: SessionDeps) {}

  welcome(): void {
    this.deps.send({
      type: 'welcome',
      protocol: PROTOCOL_VERSION,
      serverTime: this.deps.now(),
      mode: this.deps.mode,
      providers: this.deps.providers,
    });
  }

  async handle(raw: string): Promise<void> {
    const t1 = this.deps.now();
    const msg = parseClientMsg(raw);
    if (!msg) {
      this.deps.send({ type: 'error', code: 'bad_message', message: 'Mensaje no válido' });
      return;
    }
    switch (msg.type) {
      case 'ping':
        this.deps.send({ type: 'pong', id: msg.id, t0: msg.t0, t1, t2: this.deps.now() });
        return;
      case 'hello':
        if (msg.protocol !== PROTOCOL_VERSION) {
          this.deps.send({ type: 'error', code: 'protocol', message: `Protocolo ${msg.protocol} no soportado (servidor: ${PROTOCOL_VERSION})` });
        }
        return;
      case 'unsubscribe':
        this.subscribeSeq++;
        this.approaches = [];
        this.rejected = [];
        this.lastSentKey = '';
        return;
      case 'subscribe': {
        const seq = ++this.subscribeSeq;
        const { accepted, rejected } = filterWindow(msg);
        const approaches = await this.deps.catalog.resolveApproaches(accepted);
        if (seq !== this.subscribeSeq) return; // llegó otra suscripción mientras tanto
        this.approaches = approaches;
        this.rejected = rejected;
        this.lastSentKey = '';
        this.deps.onSubscribed?.(this);
        return;
      }
    }
  }
}
