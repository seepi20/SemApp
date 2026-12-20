import { Redis } from 'ioredis';
import type { SignalApproachState } from '@semapp/shared';

/**
 * Último estado resuelto por aproximación, con caducidad corta. Con Redis lo
 * comparten varias instancias de la API (y servirá a los proveedores de las
 * fases 5-6, que escriben desde procesos aparte). Sin REDIS_URL, en memoria.
 */
export interface StateCache {
  readonly kind: 'memory' | 'redis';
  putMany(states: readonly SignalApproachState[], ttlMs: number): Promise<void>;
  getMany(approachIds: readonly string[]): Promise<(SignalApproachState | null)[]>;
  close(): Promise<void>;
}

export class MemoryStateCache implements StateCache {
  readonly kind = 'memory' as const;
  private readonly map = new Map<string, { s: SignalApproachState; exp: number }>();

  constructor(private readonly clock: () => number = Date.now) {}

  async putMany(states: readonly SignalApproachState[], ttlMs: number): Promise<void> {
    const exp = this.clock() + ttlMs;
    for (const s of states) this.map.set(s.approachId, { s, exp });
    if (this.map.size > 50_000) {
      const now = this.clock();
      for (const [k, v] of this.map) if (v.exp < now) this.map.delete(k);
    }
  }

  async getMany(ids: readonly string[]): Promise<(SignalApproachState | null)[]> {
    const now = this.clock();
    return ids.map((id) => {
      const v = this.map.get(id);
      return v && v.exp >= now ? v.s : null;
    });
  }

  async close(): Promise<void> {}
}

/** Sin Docker en el PC de desarrollo, NO probado contra un Redis real. */
export class RedisStateCache implements StateCache {
  readonly kind = 'redis' as const;
  private readonly redis: Redis;

  constructor(url: string) {
    this.redis = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: false });
  }

  async putMany(states: readonly SignalApproachState[], ttlMs: number): Promise<void> {
    if (states.length === 0) return;
    const m = this.redis.multi();
    for (const s of states) m.set(`sig:${s.approachId}`, JSON.stringify(s), 'PX', ttlMs);
    await m.exec();
  }

  async getMany(ids: readonly string[]): Promise<(SignalApproachState | null)[]> {
    if (ids.length === 0) return [];
    const raw = await this.redis.mget(ids.map((id) => `sig:${id}`));
    return raw.map((r) => (r ? (JSON.parse(r) as SignalApproachState) : null));
  }

  async close(): Promise<void> {
    await this.redis.quit();
  }
}
