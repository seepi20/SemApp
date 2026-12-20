import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { parseBbox, type ServerMsg } from '@semapp/shared';
import { SignalAggregator } from './aggregator/aggregator';
import { buildCoverage } from './coverage';
import { PostgisCrowdStore } from './crowd/postgis';
import { CrowdService } from './crowd/service';
import { MemoryCrowdStore } from './crowd/store';
import type { CrowdStore } from './crowd/types';
import { parseTraceUpload } from './crowd/validate';
import { CrowdEstimateProvider } from './providers/crowd/CrowdEstimateProvider';
import type { Config } from './config';
import { MockSignalProvider } from './providers/mock/MockSignalProvider';
import type { OfficialProvider } from './providers/official/base';
import { createOfficialProviders } from './providers/official/factory';
import type { OfficialStatus } from './providers/official/types';
import type { SignalProvider } from './providers/types';
import { MemoryCatalog, type SignalCatalog } from './store/catalog';
import { PostgisCatalog } from './store/postgis';
import { MemoryStateCache, RedisStateCache, type StateCache } from './store/stateCache';
import { SignalHub } from './ws/hub';
import { ClientSession } from './ws/session';

export interface AppDeps {
  catalog?: SignalCatalog;
  cache?: StateCache;
  providers?: SignalProvider[];
  now?: () => number;
  logger?: boolean;
  crowdStore?: CrowdStore;
  /** Fuentes oficiales ya creadas (tests). Si no, salen de cfg.official. */
  official?: OfficialProvider[];
}

/**
 * Proveedores según el modo. El simulador solo en desarrollo/demo, nunca en
 * producción. El colaborativo (Fase 5) en todos los modos si está activo.
 * Fase 6: DGT 3.0 y ayuntamientos (official, prioridad 100), por encima de los dos.
 */
export function defaultProviders(cfg: Config, crowd: CrowdService | null = null, official: readonly OfficialProvider[] = []): SignalProvider[] {
  const list: SignalProvider[] = [...official];
  if (crowd) list.push(new CrowdEstimateProvider(crowd));
  if (cfg.mode === 'development' || cfg.mode === 'demo') list.push(new MockSignalProvider(cfg.mode));
  return list;
}

export async function buildApp(cfg: Config, deps: AppDeps = {}): Promise<{ app: FastifyInstance; hub: SignalHub }> {
  const now = deps.now ?? Date.now;
  const catalog = deps.catalog ?? (cfg.databaseUrl ? new PostgisCatalog(cfg.databaseUrl) : new MemoryCatalog());
  const cache = deps.cache ?? (cfg.redisUrl ? new RedisStateCache(cfg.redisUrl) : new MemoryStateCache(now));
  const crowdStore = cfg.crowdEnabled
    ? (deps.crowdStore ?? (cfg.databaseUrl ? new PostgisCrowdStore(cfg.databaseUrl) : new MemoryCrowdStore()))
    : null;
  const crowd = crowdStore ? new CrowdService({ store: crowdStore, catalog, now, tz: cfg.crowdTz }) : null;
  // Fuentes oficiales: solo las que tienen credenciales/configuración; el resto sale en /health con el motivo.
  let official: OfficialProvider[] = [];
  let officialDisabled: OfficialStatus[] = [];
  if (deps.official) official = deps.official;
  else if (!deps.providers) ({ providers: official, disabled: officialDisabled } = createOfficialProviders(cfg.official, now));
  const aggregator = new SignalAggregator(deps.providers ?? defaultProviders(cfg, crowd, official), crowd?.accuracy ?? null);
  const hub = new SignalHub(aggregator, cache, now, cfg.pushIntervalMs);

  const app = Fastify({ logger: deps.logger === false ? false : { level: cfg.logLevel } });
  await app.register(websocket, { options: { maxPayload: 64 * 1024 } });

  app.get('/health', async () => ({
    ok: true,
    mode: cfg.mode,
    serverTime: now(),
    storage: { catalog: catalog.kind, cache: cache.kind },
    providers: aggregator.providerNames,
    clients: hub.size,
    crowd: crowd ? { store: crowdStore!.kind, openTrips: crowd.openTrips, tz: crowd.tz } : null,
    // Fase 6: cada fuente oficial, activa o no, con su conexión o el motivo.
    official: [...official.map((p) => p.status()), ...officialDisabled],
  }));

  if (crowd) registerCrowdRoutes(app, cfg, crowd, now);

  /**
   * Fase 7: mapa de cobertura (oficial / estimado / sin datos) de una caja
   * "oeste,sur,este,norte". Datos agregados, nada personal. CORS para la PWA.
   */
  app.get('/coverage', async (req, reply) => {
    const origin = req.headers.origin;
    if (origin && (!cfg.allowedOrigins.length || cfg.allowedOrigins.includes(origin))) {
      reply.header('access-control-allow-origin', origin);
      reply.header('vary', 'origin');
    }
    const bbox = parseBbox((req.query as Record<string, unknown> | undefined)?.bbox);
    if (!bbox) return reply.code(400).send({ ok: false, error: 'bbox no válida: oeste,sur,este,norte (máx. 0,5°)' });
    return buildCoverage(bbox, { catalog, official, crowd, now });
  });

  /** Hora del servidor por HTTP (respaldo; la app usa el ping del WebSocket). */
  app.get('/time', async () => ({ serverTime: now() }));

  app.get('/ws', { websocket: true }, (socket, req) => {
    const origin = req.headers.origin;
    if (cfg.allowedOrigins.length && origin && !cfg.allowedOrigins.includes(origin)) {
      socket.close(1008, 'origin');
      return;
    }
    const send = (msg: ServerMsg) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
    };
    const session = new ClientSession({
      catalog,
      send,
      now,
      mode: cfg.mode,
      providers: aggregator.providerNames,
      onSubscribed: (s) => void hub.pushNow(s),
    });
    const remove = hub.add(session, send);
    session.welcome();
    socket.on('message', (data: Buffer, isBinary: boolean) => {
      if (isBinary) return;
      session.handle(data.toString('utf8')).catch((err: unknown) => {
        req.log.error({ err }, 'ws handle');
        send({ type: 'error', code: 'internal', message: 'Error interno' });
      });
    });
    socket.on('close', remove);
  });

  let maintenance: NodeJS.Timeout | null = null;
  app.addHook('onReady', async () => {
    hub.start();
    // Las fuentes oficiales arrancan en paralelo; una que falla no frena a las demás.
    await Promise.allSettled(
      official.map((p) => p.start().catch((err: unknown) => app.log.error({ err, provider: p.name }, 'fuente oficial'))),
    );
    if (crowd) {
      await crowd.refreshAccuracy().catch((err: unknown) => app.log.error({ err }, 'crowd accuracy'));
      // Cierra trayectos abandonados y borra lo que pase de 30 días.
      maintenance = setInterval(() => void crowd.maintenance().catch((err: unknown) => app.log.error({ err }, 'crowd maintenance')), CROWD_MAINTENANCE_MS);
      maintenance.unref();
    }
  });
  app.addHook('onClose', async () => {
    hub.stop();
    if (maintenance) clearInterval(maintenance);
    await Promise.allSettled([catalog.close(), cache.close(), crowdStore?.close(), ...official.map((p) => p.stop())]);
  });

  return { app, hub };
}

export const CROWD_MAINTENANCE_MS = 60_000;
/** Subidas por IP y ventana (la IP solo vive en memoria, para frenar abusos; no se guarda). */
export const UPLOAD_WINDOW_MS = 10 * 60_000;

function registerCrowdRoutes(app: FastifyInstance, cfg: Config, crowd: CrowdService, now: () => number): void {
  const originOk = (origin: string | undefined) => !origin || !cfg.allowedOrigins.length || cfg.allowedOrigins.includes(origin);
  // La PWA (GitHub Pages) está en otro origen: CORS solo para /crowd/*.
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/crowd/')) return;
    const origin = req.headers.origin;
    if (origin && originOk(origin)) {
      reply.header('access-control-allow-origin', origin);
      reply.header('vary', 'origin');
    }
  });
  app.options('/crowd/traces', async (req, reply) => {
    if (!originOk(req.headers.origin)) return reply.code(403).send();
    reply.header('access-control-allow-methods', 'POST, OPTIONS');
    reply.header('access-control-allow-headers', 'content-type');
    reply.header('access-control-max-age', '600');
    return reply.code(204).send();
  });

  const hits = new Map<string, { n: number; until: number }>();
  const limited = (ip: string): boolean => {
    const t = now();
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.until < t) hits.delete(k);
    const h = hits.get(ip);
    if (!h || h.until < t) {
      hits.set(ip, { n: 1, until: t + UPLOAD_WINDOW_MS });
      return false;
    }
    h.n++;
    return h.n > cfg.crowdUploadLimit;
  };

  /**
   * Subida anónima de un trozo de trayecto (solo si el usuario activó
   * "Compartir datos anónimos"). Nada de cuentas, cookies ni ids de dispositivo.
   */
  // logLevel warn: no se registra cada subida (ni su IP) en los logs.
  app.post('/crowd/traces', { bodyLimit: 1024 * 1024, logLevel: 'warn' }, async (req, reply) => {
    if (!originOk(req.headers.origin)) return reply.code(403).send({ ok: false, error: 'origen no permitido' });
    if (limited(req.ip)) return reply.code(429).send({ ok: false, error: 'demasiadas subidas' });
    const parsed = parseTraceUpload(req.body);
    if (!parsed.ok) return reply.code(400).send({ ok: false, error: parsed.error });
    const r = await crowd.ingest(parsed.data, now());
    if (!r.ok) return reply.code(r.status).send({ ok: false, error: r.error });
    return { ok: true, accepted: r.accepted };
  });

  /** Precisión de la validación por cruce y por fuente (datos agregados, sin trazas). */
  app.get('/crowd/accuracy', async () => ({
    bySource: crowd.accuracy.bySource(),
    byApproach: crowd.accuracy.list(),
  }));
}
