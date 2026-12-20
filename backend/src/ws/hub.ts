import type { ServerMsg, SignalApproachState } from '@semapp/shared';
import type { SignalAggregator } from '../aggregator/aggregator';
import type { Approach } from '../providers/types';
import type { StateCache } from '../store/stateCache';
import type { ClientSession } from './session';

interface Entry {
  session: ClientSession;
  send: (msg: ServerMsg) => void;
}

/** Cada cuánto se mira si algo cambió (un cambio de color se empuja enseguida). */
export const HUB_TICK_MS = 250;

/**
 * Empuja a cada cliente el estado de SU ventana: inmediatamente si cambia un
 * color o un fin de fase, y al menos cada `pushIntervalMs` para que el dato
 * oficial nunca pase de 3 s sin confirmar.
 */
export class SignalHub {
  private readonly entries = new Set<Entry>();
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly aggregator: SignalAggregator,
    private readonly cache: StateCache,
    private readonly now: () => number,
    private readonly pushIntervalMs: number,
  ) {}

  add(session: ClientSession, send: (msg: ServerMsg) => void): () => void {
    const e = { session, send };
    this.entries.add(e);
    return () => this.entries.delete(e);
  }

  get size(): number {
    return this.entries.size;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), HUB_TICK_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Empuja ya el estado de una sesión (tras suscribirse). */
  async pushNow(session: ClientSession): Promise<void> {
    for (const e of this.entries) if (e.session === session) await this.pushTo([e], true);
  }

  async tick(): Promise<void> {
    if (this.running) return; // el anterior aún no acabó
    this.running = true;
    try {
      await this.pushTo([...this.entries], false);
    } finally {
      this.running = false;
    }
  }

  private async pushTo(entries: Entry[], force: boolean): Promise<void> {
    const active = entries.filter((e) => e.session.approaches.length > 0);
    if (active.length === 0) return;
    // Una sola consulta por aproximación aunque la compartan varios coches.
    const unique = new Map<string, Approach>();
    for (const e of active) for (const a of e.session.approaches) unique.set(a.approachId, a);
    const serverNow = this.now();
    const states = await this.aggregator.resolve([...unique.values()], serverNow);
    await this.cache.putMany(states, 5000).catch(() => undefined);
    const byId = new Map<string, SignalApproachState>(states.map((s) => [s.approachId, s]));

    for (const e of active) {
      const mine = e.session.approaches.map((a) => byId.get(a.approachId)).filter((s): s is SignalApproachState => !!s);
      const key = mine.map((s) => `${s.approachId}|${s.state}|${s.likelyEndTime}|${s.minEndTime}|${s.maxEndTime}`).join(',');
      const due = serverNow - e.session.lastSentAt >= this.pushIntervalMs;
      if (!force && !due && key === e.session.lastSentKey) continue;
      e.session.lastSentKey = key;
      e.session.lastSentAt = serverNow;
      e.send({
        type: 'signals',
        serverTime: serverNow,
        signals: mine,
        ...(e.session.rejected.length ? { rejected: e.session.rejected } : {}),
      });
    }
  }
}
