import { Platform } from 'react-native';
import { env } from '../../config/env';
import type { LngLat } from '../../lib/geo';
import { storage } from '../../lib/storage';

/**
 * Geocodificación inversa con Nominatim, cumpliendo su política de uso
 * (https://operations.osmfoundation.org/policies/nominatim/):
 * - Como mucho 1 petición por segundo (aquí 1,1 s), una detrás de otra.
 * - Resultados en caché: no se repite la misma consulta.
 * - Identificación: en web la da el Referer del navegador; en nativo se
 *   manda un User-Agent propio (en web no, porque forzaría un preflight).
 * - Solo bajo demanda (una vez por ruta), nunca en bucle ni en segundo plano.
 * - Atribución "© OpenStreetMap" visible donde se muestra el resultado.
 */
export const NOMINATIM_MIN_INTERVAL_MS = 1100;
const CACHE_PREFIX = 'semapp.rev.';
const CACHE_MAX = 200;

/** Cola con separación mínima entre llamadas. */
export class Throttle {
  private last = -Infinity;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly intervalMs: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(async () => {
      const wait = this.last + this.intervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
      this.last = this.now();
      return fn();
    });
    // Un fallo no debe bloquear la cola.
    this.chain = next.catch(() => undefined);
    return next;
  }
}

interface NominatimAddress {
  road?: string;
  pedestrian?: string;
  house_number?: string;
  neighbourhood?: string;
  suburb?: string;
  city?: string;
  town?: string;
  village?: string;
}

/** Texto corto para un resultado de /reverse: "Calle de Alcalá 42, Madrid". */
export function formatReverse(body: unknown): string | null {
  const b = body as { name?: string; address?: NominatimAddress; display_name?: string } | null;
  if (!b || typeof b !== 'object') return null;
  const a = b.address ?? {};
  const road = a.road || a.pedestrian;
  const street = road ? `${road}${a.house_number ? ` ${a.house_number}` : ''}` : b.name || '';
  const place = a.city || a.town || a.village || a.suburb || a.neighbourhood || '';
  const text = [street, place].filter(Boolean).join(', ');
  if (text) return text;
  return b.display_name ? b.display_name.split(',').slice(0, 2).join(',').trim() : null;
}

const cacheKey = (p: LngLat) => `${p[1].toFixed(4)},${p[0].toFixed(4)}`; // ~11 m
const memory = new Map<string, string>();

export function createReverseGeocoder(
  fetchImpl: typeof fetch = (...a) => fetch(...a),
  throttle: Throttle = new Throttle(NOMINATIM_MIN_INTERVAL_MS),
) {
  const inFlight = new Map<string, Promise<string | null>>();

  return async function reverseGeocode(p: LngLat): Promise<string | null> {
    const key = cacheKey(p);
    const hit = memory.get(key) ?? storage.get(CACHE_PREFIX + key);
    if (hit) {
      memory.set(key, hit);
      return hit;
    }
    const pending = inFlight.get(key);
    if (pending) return pending;

    const params = new URLSearchParams({
      format: 'jsonv2',
      lat: p[1].toFixed(5),
      lon: p[0].toFixed(5),
      zoom: '18',
      addressdetails: '1',
      'accept-language': 'es',
    });
    const headers: Record<string, string> =
      Platform.OS === 'web' ? {} : { 'User-Agent': 'SemApp/0.1 (navegacion con semaforos)' };
    const job = throttle
      .run(async () => {
        const res = await fetchImpl(`${env.nominatimUrl}/reverse?${params.toString()}`, { headers });
        if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
        return formatReverse(await res.json());
      })
      .then((text) => {
        if (text) {
          if (memory.size >= CACHE_MAX) memory.delete(memory.keys().next().value as string);
          memory.set(key, text);
          storage.set(CACHE_PREFIX + key, text);
        }
        return text;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, job);
    return job;
  };
}

/** Instancia única de la app (una sola cola para respetar el límite global). */
export const reverseGeocode = createReverseGeocoder();

/** Solo para tests. */
export function clearReverseCache(): void {
  memory.clear();
}
