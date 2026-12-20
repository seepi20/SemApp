import postgres from 'postgres';
import type { SignalSource } from '@semapp/shared';
import type { CrowdEvent, CrowdEventKind, CrowdStore, StoredCrossing, StoredIssue, StoredTrace } from './types';

/**
 * Almacén de la Fase 5 en PostgreSQL (db/migrations/002_crowd.sql y 003_crowd_issues.sql).
 * Sin Docker en el PC de desarrollo NO está probado contra una base real: los
 * tests usan MemoryCrowdStore, que tiene el mismo comportamiento.
 */
export class PostgisCrowdStore implements CrowdStore {
  readonly kind = 'postgis' as const;
  private readonly sql: postgres.Sql;

  constructor(url: string) {
    this.sql = postgres(url, { max: 5, idle_timeout: 30 });
  }

  async saveTrace(trace: StoredTrace): Promise<void> {
    await this.sql`insert into crowd_traces (received_at, points)
                   values (${new Date(trace.receivedAt)}, ${this.sql.json(trace.points as never)})`;
  }

  async addEvents(events: readonly CrowdEvent[]): Promise<void> {
    if (!events.length) return;
    const rows = events.map((e) => ({ approach_id: e.approachId, kind: e.kind, t: new Date(e.t) }));
    await this.sql`insert into crowd_events ${this.sql(rows)}`;
  }

  async addCrossings(crossings: readonly StoredCrossing[]): Promise<void> {
    if (!crossings.length) return;
    const rows = crossings.map((c) => ({
      approach_id: c.approachId,
      signal_id: c.signalId,
      source: c.source,
      hit: c.hit,
      t: new Date(c.t),
    }));
    await this.sql`insert into crowd_crossings ${this.sql(rows)}`;
  }

  async eventsFor(approachId: string, since: number): Promise<CrowdEvent[]> {
    const rows = await this.sql<{ kind: CrowdEventKind; t: Date }[]>`
      select kind, t from crowd_events where approach_id = ${approachId} and t >= ${new Date(since)}`;
    return rows.map((r) => ({ approachId, kind: r.kind, t: r.t.getTime() }));
  }

  async crossingsSince(since: number): Promise<StoredCrossing[]> {
    const rows = await this.sql<{ approach_id: string; signal_id: string; source: SignalSource; hit: boolean; t: Date }[]>`
      select approach_id, signal_id, source, hit, t from crowd_crossings where t >= ${new Date(since)}`;
    return rows.map((r) => ({ approachId: r.approach_id, signalId: r.signal_id, source: r.source, hit: r.hit, t: r.t.getTime() }));
  }

  async addIssues(issues: readonly StoredIssue[]): Promise<void> {
    if (!issues.length) return;
    const rows = issues.map((x) => ({ signal_id: x.signalId, kind: x.kind, t: new Date(x.t) }));
    await this.sql`insert into crowd_issues ${this.sql(rows)}`;
  }

  async issuesFor(signalId: string, since: number): Promise<StoredIssue[]> {
    const rows = await this.sql<{ kind: StoredIssue['kind']; t: Date }[]>`
      select kind, t from crowd_issues where signal_id = ${signalId} and t >= ${new Date(since)}`;
    return rows.map((r) => ({ signalId, kind: r.kind, t: r.t.getTime() }));
  }

  async purge(before: number): Promise<{ traces: number; events: number; crossings: number; issues: number }> {
    const b = new Date(before);
    const traces = await this.sql`delete from crowd_traces where received_at < ${b}`;
    const events = await this.sql`delete from crowd_events where t < ${b}`;
    const crossings = await this.sql`delete from crowd_crossings where t < ${b}`;
    const issues = await this.sql`delete from crowd_issues where t < ${b}`;
    return { traces: traces.count, events: events.count, crossings: crossings.count, issues: issues.count };
  }

  async close(): Promise<void> {
    await this.sql.end({ timeout: 5 });
  }
}
