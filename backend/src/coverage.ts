import {
  countCoverage,
  COVERAGE_MAX_CROSSINGS,
  ISSUE_MIN_REPORTS,
  ISSUE_WINDOW_MS,
  distanceMeters,
  type Bbox,
  type CoverageCrossing,
  type CoverageResponse,
} from '@semapp/shared';
import type { CrowdService } from './crowd/service';
import type { OfficialProvider } from './providers/official/base';
import { MATCH_RADIUS_M } from './providers/official/store';
import type { SignalCatalog } from './store/catalog';

export interface CoverageDeps {
  catalog: SignalCatalog;
  official: readonly OfficialProvider[];
  crowd: CrowdService | null;
  now: () => number;
}

/**
 * Mapa de cobertura (Fase 7). Cada cruce es:
 * - 'official' si hay un cruce oficial (DGT 3.0 / ayuntamiento) a ≤ 40 m;
 * - 'estimate' si el colaborativo tiene un modelo con confianza ≥ 0,6 ahora;
 * - 'none' en otro caso. El simulador nunca cuenta como cobertura.
 *
 * Los semáforos salen del catálogo (los que han pedido las apps) y de la
 * topología oficial (aunque nadie haya pasado aún por ellos).
 */
export async function buildCoverage(bbox: Bbox, d: CoverageDeps): Promise<CoverageResponse> {
  const max = COVERAGE_MAX_CROSSINGS;
  const signals = await d.catalog.signalsInBbox(bbox, max + 1);
  const officials = d.official.flatMap((p) => p.intersectionsIn(bbox).map((x) => ({ ...x, provider: p.name })));
  const usedOfficial = new Set<string>();
  const now = d.now();

  const out: CoverageCrossing[] = [];
  for (const s of signals.slice(0, max)) {
    const near = officials.find((o) => distanceMeters(o, s) <= MATCH_RADIUS_M);
    if (near) {
      usedOfficial.add(`${near.provider}:${near.key}`);
      out.push({ id: s.signalId, lat: s.lat, lon: s.lon, type: 'official' });
      continue;
    }
    let estimate = false;
    if (d.crowd) {
      for (const ap of s.approaches) {
        if (await d.crowd.hasEstimate(ap.approachId, now)) {
          estimate = true;
          break;
        }
      }
    }
    if (estimate || !d.crowd) {
      out.push({ id: s.signalId, lat: s.lat, lon: s.lon, type: estimate ? 'estimate' : 'none' });
      continue;
    }
    // Sin datos: cuánto se ha recogido ya (lo mejor de sus aproximaciones) y avisos manuales.
    const row: CoverageCrossing = { id: s.signalId, lat: s.lat, lon: s.lon, type: 'none' };
    let best: number | null = null;
    for (const ap of s.approaches) {
      const p = await d.crowd.progress(ap.approachId, now);
      if (p !== null && (best === null || p > best)) best = p;
    }
    if (best !== null) row.progress = best;
    const issue = await d.crowd.issue(s.signalId, now, ISSUE_MIN_REPORTS, ISSUE_WINDOW_MS);
    if (issue) row.issue = issue;
    out.push(row);
  }
  for (const o of officials) {
    if (out.length >= max) break;
    const id = `${o.provider}:${o.key}`;
    if (!usedOfficial.has(id)) out.push({ id: `official:${id}`, lat: o.lat, lon: o.lon, type: 'official' });
  }
  const truncated = signals.length > max || out.length >= max;
  return { bbox, crossings: out, counts: countCoverage(out), truncated };
}
