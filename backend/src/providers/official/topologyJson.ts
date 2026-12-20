import { translateMap, unwrapJ2735 } from './j2735';
import { fromSimple, simpleTopologySchema } from './topology';
import type { IntersectionTopology } from './types';

/**
 * Respuesta de topología → cruces. Acepta MAP J2735 (uno o una lista) o el
 * formato simple { intersections: [{ id, lat, lon, approaches }] }.
 */
export function translateTopologyJson(json: unknown, j2735Keys: boolean): IntersectionTopology[] {
  const items = Array.isArray(json) ? json : [json];
  const out: IntersectionTopology[] = [];
  for (const item of items) {
    const m = unwrapJ2735(item);
    if (m?.kind === 'map') {
      out.push(...translateMap(m.body));
      continue;
    }
    const simple = simpleTopologySchema.safeParse(item);
    if (simple.success) out.push(...fromSimple(simple.data.intersections, j2735Keys));
  }
  return out;
}
