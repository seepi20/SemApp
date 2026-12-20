import postgres from 'postgres';
import { approachIdOf, matchApproach, normalizeHeading, type Bbox, type SubscribeSignal } from '@semapp/shared';
import type { Approach } from '../providers/types';
import type { CatalogSignal, SignalCatalog } from './catalog';

/**
 * Catálogo en PostgreSQL + PostGIS (tablas en db/migrations/001_init.sql).
 * Se usa cuando hay DATABASE_URL (docker-compose). Sin Docker en el PC de
 * desarrollo esta clase NO está probada contra una base real: los tests usan
 * MemoryCatalog, que aplica las mismas reglas de asociación.
 */
export class PostgisCatalog implements SignalCatalog {
  readonly kind = 'postgis' as const;
  private readonly sql: postgres.Sql;

  constructor(url: string) {
    this.sql = postgres(url, { max: 10, idle_timeout: 30 });
  }

  async resolveApproaches(list: readonly SubscribeSignal[]): Promise<Approach[]> {
    if (list.length === 0) return [];
    const sql = this.sql;
    return sql.begin(async (tx) => {
      for (const s of list) {
        await tx`
          insert into signals (id, geom)
          values (${s.id}, ST_SetSRID(ST_MakePoint(${s.lon}, ${s.lat}), 4326)::geography)
          on conflict (id) do update set last_seen = now()`;
      }
      const ids = list.map((s) => s.id);
      const rows = await tx<{ id: string; signal_id: string; heading: number; lat: number; lon: number }[]>`
        select a.id, a.signal_id, a.heading, ST_Y(s.geom::geometry) as lat, ST_X(s.geom::geometry) as lon
        from approaches a join signals s on s.id = a.signal_id
        where a.signal_id = any(${ids})`;
      const bySignal = new Map<string, Approach[]>();
      for (const r of rows) {
        const arr = bySignal.get(r.signal_id) ?? [];
        arr.push({ approachId: r.id, signalId: r.signal_id, heading: r.heading, lat: r.lat, lon: r.lon });
        bySignal.set(r.signal_id, arr);
      }
      const out: Approach[] = [];
      for (const s of list) {
        const known = bySignal.get(s.id) ?? [];
        const heading = normalizeHeading(s.approachHeading);
        const i = matchApproach(known.map((a) => a.heading), heading);
        if (i >= 0) {
          out.push(known[i]);
          continue;
        }
        const ap: Approach = { approachId: approachIdOf(s.id, heading), signalId: s.id, heading, lat: s.lat, lon: s.lon };
        await tx`insert into approaches (id, signal_id, heading) values (${ap.approachId}, ${s.id}, ${heading})
                 on conflict (id) do nothing`;
        known.push(ap);
        bySignal.set(s.id, known);
        out.push(ap);
      }
      return out;
    });
  }

  async signalsInBbox(bbox: Bbox, limit: number): Promise<CatalogSignal[]> {
    const [w, s, e, n] = bbox;
    const rows = await this.sql<{ id: string; lat: number; lon: number; approach_id: string | null; heading: number | null }[]>`
      with box as (
        select id, geom from signals
        where geom && ST_MakeEnvelope(${w}, ${s}, ${e}, ${n}, 4326)::geography
        limit ${limit}
      )
      select b.id, ST_Y(b.geom::geometry) as lat, ST_X(b.geom::geometry) as lon, a.id as approach_id, a.heading
      from box b left join approaches a on a.signal_id = b.id`;
    const by = new Map<string, CatalogSignal>();
    for (const r of rows) {
      let sig = by.get(r.id);
      if (!sig) {
        sig = { signalId: r.id, lat: r.lat, lon: r.lon, approaches: [] };
        by.set(r.id, sig);
      }
      if (r.approach_id !== null && r.heading !== null)
        sig.approaches.push({ approachId: r.approach_id, signalId: r.id, heading: r.heading, lat: r.lat, lon: r.lon });
    }
    return [...by.values()];
  }

  async close(): Promise<void> {
    await this.sql.end({ timeout: 5 });
  }
}
