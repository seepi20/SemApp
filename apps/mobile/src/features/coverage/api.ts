import { countCoverage, type Bbox, type CoverageCrossing, type CoverageResponse } from '@semapp/shared';
import { env } from '../../config/env';

const TYPES = new Set(['official', 'estimate', 'none']);

/** Valida la respuesta: lo que no encaja se descarta, nunca se rellena. */
export function parseCoverage(raw: unknown, bbox: Bbox): CoverageResponse {
  const v = raw as { crossings?: unknown; truncated?: unknown } | null;
  const list = Array.isArray(v?.crossings) ? v.crossings : [];
  const crossings: CoverageCrossing[] = [];
  for (const c of list as Record<string, unknown>[]) {
    if (
      c &&
      typeof c.id === 'string' &&
      Number.isFinite(c.lat) &&
      Number.isFinite(c.lon) &&
      typeof c.type === 'string' &&
      TYPES.has(c.type)
    ) {
      const row: CoverageCrossing = { id: c.id, lat: c.lat as number, lon: c.lon as number, type: c.type as CoverageCrossing['type'] };
      // Solo en "sin datos": progreso de la recogida (0-1) y avisos manuales.
      if (row.type === 'none') {
        const p = c.progress;
        if (typeof p === 'number' && Number.isFinite(p) && p >= 0 && p < 1) row.progress = p;
        if (c.issue === 'off' || c.issue === 'missing') row.issue = c.issue;
      }
      crossings.push(row);
    }
  }
  return { bbox, crossings, counts: countCoverage(crossings), truncated: v?.truncated === true };
}

/** GET /coverage?bbox= del backend. Lanza si no hay servidor o no responde. */
export async function fetchCoverage(bbox: Bbox, signal?: AbortSignal): Promise<CoverageResponse> {
  if (!env.crowdApiUrl) throw new Error('sin servidor');
  const url = `${env.crowdApiUrl}/coverage?bbox=${bbox.map((n) => n.toFixed(5)).join(',')}`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseCoverage(await res.json(), bbox);
}
