import { distanceMeters, inBbox, matchApproach, type Bbox } from '@semapp/shared';
import type { Approach, ProviderReading } from '../types';
import type { GroupPhase, IntersectionPhases, IntersectionTopology } from './types';

/** Radio para asociar un semáforo de OSM a un cruce oficial (el nodo de OSM suele estar en la línea de detención). */
export const MATCH_RADIUS_M = 40;
/** Un dato que adelanta al reloj del servidor más de esto se trata como recibido ahora. */
const FUTURE_SLACK_MS = 1000;
/** Fases más viejas que esto se borran (ya hace rato que son 'unknown'). */
const DROP_AFTER_MS = 60_000;

interface StoredPhases {
  groups: Map<number, GroupPhase>;
  lastUpdate: number;
}

interface Match {
  key: string;
  groups: number[];
}

/**
 * Guarda la topología y las últimas fases de una fuente oficial y las traduce
 * a lecturas del catálogo (semáforo de OSM + rumbo de llegada).
 *
 * Nunca rellena huecos: si el grupo no tiene fase, si la fase no trae tiempos
 * suficientes o si los grupos de un brazo no coinciden, la aproximación se
 * omite (→ siguiente fuente o 'unknown'). La caducidad de 3 s la aplica el
 * agregador con `lastUpdate`.
 */
export class OfficialSignalStore {
  private topology = new Map<string, IntersectionTopology>();
  private phases = new Map<string, StoredPhases>();
  private matchCache = new Map<string, Match | null>();

  constructor(private readonly radiusM = MATCH_RADIUS_M) {}

  get intersections(): number {
    return this.topology.size;
  }

  /** Cruces con topología dentro de la caja (mapa de cobertura). */
  intersectionsIn(bbox: Bbox): { key: string; lat: number; lon: number }[] {
    const out: { key: string; lat: number; lon: number }[] = [];
    for (const t of this.topology.values()) if (inBbox(bbox, t.lat, t.lon)) out.push({ key: t.key, lat: t.lat, lon: t.lon });
    return out;
  }

  /** Añade o sustituye la topología de esos cruces. */
  upsertTopology(list: readonly IntersectionTopology[]): void {
    for (const t of list) this.topology.set(t.key, t);
    this.matchCache.clear();
  }

  /** Sustituye toda la topología (refresco completo por REST). */
  replaceTopology(list: readonly IntersectionTopology[]): void {
    this.topology = new Map(list.map((t) => [t.key, t]));
    this.matchCache.clear();
  }

  /**
   * Guarda las fases de un cruce. `lastUpdate` es la hora de recepción, o la
   * del propio mensaje si es más vieja (un mensaje que llega con retraso ya
   * viene envejecido).
   */
  updatePhases(p: IntersectionPhases, receivedAt: number): void {
    let lastUpdate = receivedAt;
    if (p.timestamp !== null && p.timestamp <= receivedAt + FUTURE_SLACK_MS) lastUpdate = Math.min(receivedAt, p.timestamp);
    const prev = this.phases.get(p.key);
    if (prev && prev.lastUpdate > lastUpdate) return; // llegó desordenado: se queda el más nuevo
    // Cada SPaT trae el estado completo del cruce: sustituye al anterior.
    this.phases.set(p.key, { groups: new Map(p.groups), lastUpdate });
  }

  /** Borra fases muy viejas (no cambia nada visible: ya eran 'unknown'). */
  prune(now: number): void {
    for (const [k, v] of this.phases) if (now - v.lastUpdate > DROP_AFTER_MS) this.phases.delete(k);
  }

  private match(ap: Approach): Match | null {
    const cached = this.matchCache.get(ap.approachId);
    if (cached !== undefined) return cached;
    let best: IntersectionTopology | null = null;
    let bestD = Infinity;
    for (const t of this.topology.values()) {
      const d = distanceMeters(ap, t);
      if (d <= this.radiusM && d < bestD) {
        best = t;
        bestD = d;
      }
    }
    let m: Match | null = null;
    if (best) {
      const i = matchApproach(best.approaches.map((a) => a.heading), ap.heading);
      if (i >= 0) {
        const a = best.approaches[i];
        m = { key: best.key, groups: a.straightGroup !== undefined ? [a.straightGroup] : [...new Set(a.signalGroups)] };
      }
    }
    this.matchCache.set(ap.approachId, m);
    return m;
  }

  read(approaches: readonly Approach[]): Map<string, ProviderReading> {
    const out = new Map<string, ProviderReading>();
    for (const ap of approaches) {
      const m = this.match(ap);
      if (!m || m.groups.length === 0) continue;
      const stored = this.phases.get(m.key);
      if (!stored) continue;
      const r = combine(m.groups.map((g) => stored.groups.get(g)), stored.lastUpdate);
      if (r) out.set(ap.approachId, r);
    }
    return out;
  }
}

function toReading(p: GroupPhase | undefined, lastUpdate: number): ProviderReading | null {
  if (!p || p.state === 'unknown') return null;
  const { minEndTime: min, maxEndTime: max } = p;
  if (min === null || max === null) return null; // sin el final máximo no hay cuenta atrás honesta
  const likely = p.likelyEndTime ?? (min === max ? min : null);
  if (likely === null) return null;
  return { state: p.state, minEndTime: min, maxEndTime: max, likelyEndTime: likely, confidence: 1, lastUpdate };
}

/** Varios grupos en el mismo brazo: solo vale si todos dicen lo mismo (al segundo). */
function combine(phases: (GroupPhase | undefined)[], lastUpdate: number): ProviderReading | null {
  const rs = phases.map((p) => toReading(p, lastUpdate));
  const first = rs[0];
  if (!first) return null;
  const sec = (n: number) => Math.round(n / 1000);
  for (const r of rs) {
    if (!r || r.state !== first.state || sec(r.likelyEndTime) !== sec(first.likelyEndTime) || sec(r.maxEndTime) !== sec(first.maxEndTime)) {
      return null;
    }
  }
  return first;
}
