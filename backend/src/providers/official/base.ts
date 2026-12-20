import type { Bbox } from '@semapp/shared';
import { PRIORITY, type Approach, type ProviderReading, type SignalProvider } from '../types';
import { OfficialSignalStore } from './store';
import type { Transport } from './transports';
import type { IntersectionPhases, IntersectionTopology, OfficialStatus } from './types';

/** Lo que saca un traductor de un mensaje: fases (SPaT), topología (MAP) o nada. */
export interface Translated {
  phases: IntersectionPhases[];
  topology: IntersectionTopology[];
}

/** Proveedor oficial que se puede arrancar, parar y consultar en /health. */
export interface OfficialProvider extends SignalProvider {
  start(): Promise<void>;
  stop(): Promise<void>;
  status(): OfficialStatus;
  /** Cruces oficiales conocidos dentro de la caja (mapa de cobertura, Fase 7). */
  intersectionsIn(bbox: Bbox): { key: string; lat: number; lon: number }[];
}

const PRUNE_MS = 30_000;

/**
 * Base de DGT 3.0 y de los ayuntamientos: un transporte en tiempo real, un
 * traductor y el almacén. La exactitud (3 s → 'unknown') la aplica el
 * agregador con `lastUpdate`; aquí solo se guarda lo que llega, tal cual.
 */
export abstract class OfficialProviderBase implements OfficialProvider {
  readonly source = 'official' as const;
  readonly priority = PRIORITY.official;
  protected readonly store = new OfficialSignalStore();
  protected connected = false;
  protected lastError: string | null = null;
  private lastMessageAt: number | null = null;
  private badMessages = 0;
  private pruneTimer: NodeJS.Timeout | null = null;

  protected constructor(
    readonly name: string,
    private readonly kind: OfficialStatus['kind'],
    protected readonly transport: Transport,
    protected readonly now: () => number,
  ) {}

  /** Formato de la fuente → modelo interno. Lanza si el mensaje no se entiende. */
  protected abstract translate(payload: unknown, topic: string | null, receivedAt: number): Translated;

  async start(): Promise<void> {
    this.transport.start({
      onMessage: (payload, topic) => this.ingest(payload, topic),
      onBadMessage: () => {
        this.badMessages++;
      },
      onConnection: (connected, err) => {
        this.connected = connected;
        if (err) this.lastError = err;
        else if (connected) this.lastError = null;
      },
    });
    this.pruneTimer = setInterval(() => this.store.prune(this.now()), PRUNE_MS);
    this.pruneTimer.unref();
  }

  async stop(): Promise<void> {
    if (this.pruneTimer) clearInterval(this.pruneTimer);
    this.pruneTimer = null;
    await this.transport.stop();
    this.connected = false;
  }

  /** Entrada común de mensajes (también la usan los tests). */
  ingest(payload: unknown, topic: string | null): void {
    const receivedAt = this.now();
    let t: Translated;
    try {
      t = this.translate(payload, topic, receivedAt);
    } catch {
      this.badMessages++;
      return;
    }
    if (t.topology.length) this.store.upsertTopology(t.topology);
    for (const p of t.phases) this.store.updatePhases(p, receivedAt);
    if (t.phases.length || t.topology.length) this.lastMessageAt = receivedAt;
    else this.badMessages++;
  }

  async read(approaches: readonly Approach[]): Promise<Map<string, ProviderReading>> {
    return this.store.read(approaches);
  }

  intersectionsIn(bbox: Bbox): { key: string; lat: number; lon: number }[] {
    return this.store.intersectionsIn(bbox);
  }

  status(): OfficialStatus {
    return {
      name: this.name,
      kind: this.kind,
      active: true,
      connected: this.connected,
      reason: this.lastError,
      lastMessageAt: this.lastMessageAt,
      intersections: this.store.intersections,
      badMessages: this.badMessages,
    };
  }
}

/** Fila de /health para una fuente que no se ha podido activar. */
export function disabledStatus(name: string, kind: OfficialStatus['kind'], reason: string): OfficialStatus {
  return { name, kind, active: false, connected: false, reason, lastMessageAt: null, intersections: 0, badMessages: 0 };
}
