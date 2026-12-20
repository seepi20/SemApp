import type { SignalSource } from '@semapp/shared';
import type { StoredCrossing } from './types';

/** Cruces validados que hacen falta para juzgar una fuente en una aproximación. */
export const MIN_VALIDATIONS = 8;
/** Por debajo de esta precisión, esa fuente en esa aproximación pasa a 'unknown'. */
export const MIN_ACCURACY = 0.7;

export interface AccuracyStat {
  approachId: string;
  signalId: string;
  source: SignalSource;
  total: number;
  hits: number;
  accuracy: number;
  degraded: boolean;
}

/**
 * Precisión de cada fuente en cada cruce (aproximación), con los cruces que
 * informa la app: ¿paró cuando se predijo rojo / pasó cuando se predijo verde?
 */
export class AccuracyTable {
  private stats = new Map<string, AccuracyStat>();

  static key(approachId: string, source: SignalSource): string {
    return `${source}|${approachId}`;
  }

  rebuild(crossings: readonly StoredCrossing[]): void {
    const m = new Map<string, AccuracyStat>();
    for (const c of crossings) {
      const k = AccuracyTable.key(c.approachId, c.source);
      const s = m.get(k) ?? { approachId: c.approachId, signalId: c.signalId, source: c.source, total: 0, hits: 0, accuracy: 0, degraded: false };
      s.total++;
      if (c.hit) s.hits++;
      m.set(k, s);
    }
    for (const s of m.values()) {
      s.accuracy = Math.round((s.hits / s.total) * 1000) / 1000;
      s.degraded = s.total >= MIN_VALIDATIONS && s.accuracy < MIN_ACCURACY;
    }
    this.stats = m;
  }

  isDegraded(approachId: string, source: SignalSource): boolean {
    return this.stats.get(AccuracyTable.key(approachId, source))?.degraded ?? false;
  }

  /** Por cruce y por fuente. */
  list(): AccuracyStat[] {
    return [...this.stats.values()].sort((a, b) => a.approachId.localeCompare(b.approachId) || a.source.localeCompare(b.source));
  }

  /** Resumen por fuente (todas las aproximaciones juntas). */
  bySource(): { source: SignalSource; total: number; hits: number; accuracy: number }[] {
    const m = new Map<SignalSource, { total: number; hits: number }>();
    for (const s of this.stats.values()) {
      const a = m.get(s.source) ?? { total: 0, hits: 0 };
      a.total += s.total;
      a.hits += s.hits;
      m.set(s.source, a);
    }
    return [...m].map(([source, a]) => ({ source, ...a, accuracy: Math.round((a.hits / a.total) * 1000) / 1000 }));
  }
}
