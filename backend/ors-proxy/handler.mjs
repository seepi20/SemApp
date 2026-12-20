/**
 * Proxy mínimo de rutas de SemApp: guarda la clave de OpenRouteService y
 * solo deja pedir rutas en coche entre dos puntos, con límites de uso.
 * Sin dependencias: usa Request/Response estándar, así funciona igual en
 * Cloudflare Workers (worker.mjs) y en Node 22 (server.mjs, Docker/Coolify).
 *
 * API:  POST /route   { "coordinates": [[lon, lat], [lon, lat]] }
 *       → GeoJSON de ORS (driving-car, instrucciones en español)
 *       GET  /health  → "ok"
 */

const ORS_URL = 'https://api.openrouteservice.org/v2/directions/driving-car/geojson';
const MAX_BODY_BYTES = 2048;

const RAD = Math.PI / 180;
function haversineKm(a, b) {
  const dLat = (b[1] - a[1]) * RAD;
  const dLon = (b[0] - a[0]) * RAD;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(s)));
}

const isCoord = (p) =>
  Array.isArray(p) &&
  p.length === 2 &&
  p.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
  Math.abs(p[0]) <= 180 &&
  Math.abs(p[1]) <= 90;

/** Ventana deslizante en memoria: N peticiones por clave y periodo. */
export class RateLimiter {
  constructor(limit, windowMs, now = Date.now) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
    this.hits = new Map();
  }
  allow(key) {
    const t = this.now();
    const list = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
    if (list.length >= this.limit) {
      this.hits.set(key, list);
      return false;
    }
    list.push(t);
    this.hits.set(key, list);
    // Limpieza para que el mapa no crezca sin fin.
    if (this.hits.size > 5000) {
      for (const [k, v] of this.hits) if (!v.some((x) => t - x < this.windowMs)) this.hits.delete(k);
    }
    return true;
  }
}

/**
 * @param {object} cfg
 * @param {string} cfg.apiKey            Clave de ORS (secreto).
 * @param {string[]} cfg.allowedOrigins  Orígenes web permitidos (CORS). Vacío = ninguno.
 * @param {number} [cfg.maxKm]           Distancia máxima en línea recta.
 * @param {number} [cfg.perMinute]       Peticiones por minuto y por IP.
 * @param {number} [cfg.perDay]          Peticiones por día en total (por debajo del cupo de ORS).
 * @param {typeof fetch} [cfg.fetchImpl]
 * @param {() => number} [cfg.now]
 */
export function createHandler(cfg) {
  const fetchImpl = cfg.fetchImpl ?? fetch;
  const now = cfg.now ?? Date.now;
  const maxKm = cfg.maxKm ?? 400;
  const perIp = new RateLimiter(cfg.perMinute ?? 20, 60_000, now);
  const daily = new RateLimiter(cfg.perDay ?? 1500, 86_400_000, now);
  const origins = new Set(cfg.allowedOrigins ?? []);

  const cors = (origin) =>
    origin && origins.has(origin)
      ? {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Max-Age': '86400',
          Vary: 'Origin',
        }
      : { Vary: 'Origin' };

  const json = (status, body, origin) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(origin) },
    });

  return async function handle(request, clientIp = 'unknown') {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');

    if (request.method === 'GET' && url.pathname === '/health') {
      return new Response('ok', { status: 200, headers: { 'Content-Type': 'text/plain' } });
    }
    if (url.pathname !== '/route') return json(404, { error: 'not_found' }, origin);
    // Desde un navegador solo se acepta la web de SemApp.
    if (origin && !origins.has(origin)) return json(403, { error: 'origin_not_allowed' }, null);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, origin);
    if (!cfg.apiKey) return json(500, { error: 'missing_api_key' }, origin);

    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return json(413, { error: 'body_too_large' }, origin);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return json(400, { error: 'invalid_json' }, origin);
    }
    const coords = body?.coordinates;
    if (!Array.isArray(coords) || coords.length !== 2 || !coords.every(isCoord)) {
      return json(400, { error: 'invalid_coordinates' }, origin);
    }
    if (haversineKm(coords[0], coords[1]) > maxKm) return json(400, { error: 'too_far' }, origin);

    if (!perIp.allow(clientIp) || !daily.allow('all')) return json(429, { error: 'rate_limited' }, origin);

    let res;
    try {
      res = await fetchImpl(ORS_URL, {
        method: 'POST',
        headers: {
          Authorization: cfg.apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/geo+json, application/json',
        },
        body: JSON.stringify({ coordinates: coords, language: 'es', instructions: true, units: 'm' }),
      });
    } catch {
      return json(502, { error: 'upstream_unreachable' }, origin);
    }
    const text = await res.text();
    if (!res.ok) {
      // ORS: 404 = sin ruta / punto fuera de la red viaria; 429 = cupo agotado.
      const status = res.status === 404 || res.status === 400 ? 404 : res.status === 429 ? 429 : 502;
      return json(status, { error: 'upstream_error', upstreamStatus: res.status }, origin);
    }
    return new Response(text, {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(origin) },
    });
  };
}

/** Lee la configuración de variables de entorno (Node o Cloudflare `env`). */
export function configFromEnv(env) {
  return {
    apiKey: env.ORS_API_KEY ?? '',
    allowedOrigins: String(env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean),
    maxKm: Number(env.MAX_KM) || undefined,
    perMinute: Number(env.PER_MINUTE) || undefined,
    perDay: Number(env.PER_DAY) || undefined,
  };
}
