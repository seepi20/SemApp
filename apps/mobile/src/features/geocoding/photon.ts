import { env } from '../../config/env';
import { isValidLngLat, type LngLat } from '../../lib/geo';

export interface Place {
  id: string;
  /** Nombre principal ("Museo del Prado", "Calle de Alcalá 42"). */
  name: string;
  /** Contexto: barrio, ciudad, provincia. */
  detail: string;
  coord: LngLat;
}

interface PhotonProps {
  osm_type?: string;
  osm_id?: number;
  name?: string;
  street?: string;
  housenumber?: string;
  postcode?: string;
  district?: string;
  locality?: string;
  city?: string;
  county?: string;
  state?: string;
  country?: string;
}

/** Convierte la respuesta GeoJSON de Photon en lugares listos para la lista. */
export function parsePhoton(body: unknown): Place[] {
  const features = (body as { features?: unknown[] } | null)?.features;
  if (!Array.isArray(features)) return [];
  const out: Place[] = [];
  const seen = new Set<string>();
  for (const f of features as { geometry?: { coordinates?: unknown }; properties?: PhotonProps }[]) {
    const c = f.geometry?.coordinates;
    if (!isValidLngLat(c)) continue;
    const p = f.properties ?? {};
    const street = p.street ? `${p.street}${p.housenumber ? ` ${p.housenumber}` : ''}` : '';
    const name = p.name || street;
    if (!name) continue;
    const city = p.city || p.locality || p.county || '';
    const detail = [p.name ? street : '', p.district, city, p.state]
      .filter((x, i, a): x is string => !!x && a.indexOf(x) === i && x !== name)
      .join(', ');
    const id = p.osm_type && p.osm_id ? `${p.osm_type}${p.osm_id}` : `${c[0]},${c[1]}`;
    const key = `${name}|${detail}`;
    if (seen.has(id) || seen.has(key)) continue;
    seen.add(id);
    seen.add(key);
    out.push({ id, name, detail, coord: [c[0], c[1]] });
  }
  return out;
}

/**
 * Búsqueda de destino con Photon (komoot, datos de OSM, sin clave). Se
 * prioriza lo cercano a `near` si se conoce la posición.
 */
export async function searchPlaces(
  query: string,
  near: LngLat | null,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = (...a) => fetch(...a),
): Promise<Place[]> {
  const q = query.trim();
  if (q.length < 3) return [];
  // lang=default: nombres locales (en España, en español). 'es' no existe en Photon.
  const params = new URLSearchParams({ q, limit: '8', lang: 'default' });
  if (near) {
    // Redondeo a ~100 m: suficiente para priorizar y no da la posición exacta.
    params.set('lat', near[1].toFixed(3));
    params.set('lon', near[0].toFixed(3));
  }
  const res = await fetchImpl(`${env.photonUrl}/api/?${params.toString()}`, { signal });
  if (!res.ok) throw new Error(`Photon HTTP ${res.status}`);
  return parsePhoton(await res.json());
}
