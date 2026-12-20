import { env } from '../../config/env';
import { isValidLngLat, simplifyLine, type LngLat } from '../../lib/geo';
import { storage } from '../../lib/storage';

/** Nodo de semáforo de OSM (highway=traffic_signals). */
export interface SignalNode {
  id: number;
  coord: LngLat;
  /** traffic_signals:direction / direction, si lo tiene. */
  direction?: string;
}

/** Vía con límite de velocidad (para el límite de la calle actual). */
export interface SpeedWay {
  id: number;
  geometry: LngLat[];
  oneway: boolean;
  /** km/h en el sentido de dibujo de la vía (o en ambos). */
  forward: number | null;
  /** km/h en sentido contrario. */
  backward: number | null;
}

export interface RouteOsmData {
  signals: SignalNode[];
  ways: SpeedWay[];
}

/** Valores implícitos de España (wiki de OSM, Key:maxspeed). */
const IMPLICIT: Record<string, number> = {
  'ES:urban': 50,
  'ES:zone30': 30,
  'ES:zone20': 20,
  'ES:living_street': 20,
  'ES:rural': 90,
  'ES:trunk': 100,
  'ES:motorway': 120,
  walk: 10,
};

/** "50", "30 mph", "ES:urban" → km/h. null si no se entiende. */
export function parseMaxspeed(v: string | undefined): number | null {
  if (!v) return null;
  const s = v.trim();
  if (s in IMPLICIT) return IMPLICIT[s];
  const m = /^(\d+(?:\.\d+)?)\s*(mph|km\/h|kmh)?$/i.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2]?.toLowerCase() === 'mph' ? Math.round(n * 1.609) : n;
}

/** Consulta Overpass: semáforos y vías con maxspeed a lo largo de la ruta. */
export function buildQuery(route: readonly LngLat[]): string {
  // Ruta simplificada (error ≤ 10 m) y radio holgado; el filtro fino se
  // hace después con la geometría completa.
  let tol = 10;
  let pts = simplifyLine(route, tol);
  while (pts.length > 400) pts = simplifyLine(route, (tol *= 2));
  const poly = pts.map((p) => `${p[1].toFixed(6)},${p[0].toFixed(6)}`).join(',');
  const r = 15 + tol;
  return (
    `[out:json][timeout:25];(` +
    `node[highway=traffic_signals](around:${r},${poly});` +
    `way[highway][maxspeed](around:${r},${poly});` +
    `way[highway]["maxspeed:forward"](around:${r},${poly});` +
    `way[highway]["maxspeed:backward"](around:${r},${poly});` +
    `);out tags geom qt;`
  );
}

interface OsmElement {
  type: 'node' | 'way';
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
}

export function parseOverpass(body: unknown): RouteOsmData {
  const elements = (body as { elements?: OsmElement[] } | null)?.elements;
  const signals: SignalNode[] = [];
  const ways: SpeedWay[] = [];
  const seen = new Set<string>();
  for (const e of Array.isArray(elements) ? elements : []) {
    const key = `${e.type}${e.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const t = e.tags ?? {};
    if (e.type === 'node' && t.highway === 'traffic_signals') {
      const c: LngLat = [e.lon as number, e.lat as number];
      if (!isValidLngLat(c)) continue;
      const direction = t['traffic_signals:direction'] ?? t.direction;
      signals.push({ id: e.id, coord: c, ...(direction ? { direction } : {}) });
    } else if (e.type === 'way' && Array.isArray(e.geometry) && e.geometry.length >= 2) {
      const both = parseMaxspeed(t.maxspeed);
      const forward = parseMaxspeed(t['maxspeed:forward']) ?? both;
      const backward = parseMaxspeed(t['maxspeed:backward']) ?? both;
      if (forward === null && backward === null) continue;
      ways.push({
        id: e.id,
        geometry: e.geometry.map((g) => [g.lon, g.lat] as LngLat),
        oneway: t.oneway === 'yes' || t.oneway === '1' || t.junction === 'roundabout' || t.highway === 'motorway',
        forward,
        backward,
      });
    }
  }
  return { signals, ways };
}

// --- Red y caché -----------------------------------------------------------

const CACHE_PREFIX = 'semapp.osm.';
const CACHE_INDEX = 'semapp.osm.index';
const CACHE_TTL_MS = 7 * 24 * 3600_000;
const CACHE_MAX = 15;

/** Hash corto y estable (FNV-1a) para la clave de caché. */
export function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function readCache(key: string): RouteOsmData | null {
  try {
    const raw = storage.get(CACHE_PREFIX + key);
    if (!raw) return null;
    const { t, data } = JSON.parse(raw) as { t: number; data: RouteOsmData };
    return Date.now() - t < CACHE_TTL_MS ? data : null;
  } catch {
    return null;
  }
}

function writeCache(key: string, data: RouteOsmData): void {
  try {
    const index = (JSON.parse(storage.get(CACHE_INDEX) ?? '[]') as string[]).filter((k) => k !== key);
    index.push(key);
    while (index.length > CACHE_MAX) storage.remove(CACHE_PREFIX + (index.shift() as string));
    storage.set(CACHE_PREFIX + key, JSON.stringify({ t: Date.now(), data }));
    storage.set(CACHE_INDEX, JSON.stringify(index));
  } catch {
    // Almacenamiento lleno: se sigue sin caché.
  }
}

export interface FetchOptions {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  endpoints?: string[];
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Datos de OSM de la ruta. Overpass es un servicio gratuito y a menudo
 * saturado: se prueba cada servidor con espera creciente entre intentos
 * (política de uso: no insistir), y el resultado se guarda 7 días.
 */
export async function fetchRouteOsmData(route: readonly LngLat[], opts: FetchOptions = {}): Promise<RouteOsmData> {
  const query = buildQuery(route);
  const key = hashString(query);
  const cached = readCache(key);
  if (cached) return cached;

  const fetchImpl = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const endpoints = opts.endpoints ?? env.overpassUrls;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let lastError: unknown = null;
  let wait = 1000;
  for (let attempt = 0; attempt < endpoints.length * 2; attempt++) {
    if (opts.signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    const url = endpoints[attempt % endpoints.length];
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: opts.signal,
      });
      if (res.ok) {
        const body = (await res.json()) as unknown;
        if (body && typeof body === 'object' && 'elements' in body) {
          const data = parseOverpass(body);
          writeCache(key, data);
          return data;
        }
        lastError = new Error('Overpass: respuesta sin datos');
      } else {
        lastError = new Error(`Overpass HTTP ${res.status}`);
      }
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e;
      lastError = e;
    }
    await sleep(wait);
    wait = Math.min(8000, wait * 2);
  }
  throw lastError instanceof Error ? lastError : new Error('Overpass no responde');
}
