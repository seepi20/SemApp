import type { CrowdEvent, CrowdStore, StoredCrossing, StoredIssue, StoredTrace } from './types';

/** Almacén en memoria (una sola instancia; se pierde al reiniciar). */
export class MemoryCrowdStore implements CrowdStore {
  readonly kind = 'memory' as const;
  private traces: StoredTrace[] = [];
  private events = new Map<string, CrowdEvent[]>();
  private crossings: StoredCrossing[] = [];
  private issues: StoredIssue[] = [];

  async saveTrace(trace: StoredTrace): Promise<void> {
    this.traces.push(trace);
  }

  async addEvents(events: readonly CrowdEvent[]): Promise<void> {
    for (const e of events) {
      const arr = this.events.get(e.approachId) ?? [];
      arr.push(e);
      this.events.set(e.approachId, arr);
    }
  }

  async addCrossings(crossings: readonly StoredCrossing[]): Promise<void> {
    this.crossings.push(...crossings);
  }

  async addIssues(issues: readonly StoredIssue[]): Promise<void> {
    this.issues.push(...issues);
  }

  async eventsFor(approachId: string, since: number): Promise<CrowdEvent[]> {
    return (this.events.get(approachId) ?? []).filter((e) => e.t >= since);
  }

  async crossingsSince(since: number): Promise<StoredCrossing[]> {
    return this.crossings.filter((c) => c.t >= since);
  }

  async issuesFor(signalId: string, since: number): Promise<StoredIssue[]> {
    return this.issues.filter((x) => x.signalId === signalId && x.t >= since);
  }

  async purge(before: number): Promise<{ traces: number; events: number; crossings: number; issues: number }> {
    const t0 = this.traces.length;
    this.traces = this.traces.filter((t) => t.receivedAt >= before);
    let events = 0;
    for (const [k, arr] of this.events) {
      const kept = arr.filter((e) => e.t >= before);
      events += arr.length - kept.length;
      if (kept.length) this.events.set(k, kept);
      else this.events.delete(k);
    }
    const c0 = this.crossings.length;
    this.crossings = this.crossings.filter((c) => c.t >= before);
    const i0 = this.issues.length;
    this.issues = this.issues.filter((x) => x.t >= before);
    return { traces: t0 - this.traces.length, events, crossings: c0 - this.crossings.length, issues: i0 - this.issues.length };
  }

  /** Para tests y /health. */
  get counts(): { traces: number; events: number; crossings: number; issues: number } {
    let events = 0;
    for (const arr of this.events.values()) events += arr.length;
    return { traces: this.traces.length, events, crossings: this.crossings.length, issues: this.issues.length };
  }

  async close(): Promise<void> {}
}
