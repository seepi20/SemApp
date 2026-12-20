import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { officialConfigFromEnv, type OfficialConfig } from './providers/official/factory';

export type AppMode = 'development' | 'demo' | 'production';

const schema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(8796),
  HOST: z.string().default('0.0.0.0'),
  /** development / demo activan el simulador. production nunca. */
  APP_MODE: z.enum(['development', 'demo', 'production']).optional(),
  NODE_ENV: z.string().optional(),
  /** Sin DATABASE_URL el catálogo de semáforos vive en memoria (se avisa en /health). */
  DATABASE_URL: z.string().optional(),
  /** Sin REDIS_URL el estado vivo se guarda en memoria (una sola instancia). */
  REDIS_URL: z.string().optional(),
  /** Orígenes web permitidos para el WebSocket, separados por comas. Vacío = cualquiera (solo fuera de producción). */
  ALLOWED_ORIGINS: z.string().default(''),
  /** Cada cuánto se empuja el estado a cada cliente. */
  PUSH_INTERVAL_MS: z.coerce.number().int().min(200).max(5000).default(1000),
  LOG_LEVEL: z.string().default('info'),
  /** Fase 5: recibir trazas anónimas y estimar ciclos. '0' lo apaga. */
  CROWD_ENABLED: z.enum(['0', '1']).default('1'),
  /** Zona horaria de las franjas del estimador (la de la ciudad). */
  CROWD_TZ: z.string().default('Europe/Madrid'),
  /** Subidas por IP cada 10 min (freno a abusos; la IP no se guarda). */
  CROWD_UPLOAD_LIMIT: z.coerce.number().int().min(1).max(100_000).default(30),
  /** Fase 6: carpeta con un JSON por ayuntamiento con convenio. */
  MUNICIPAL_CITIES_DIR: z.string().optional(),
});

/** Carpeta por defecto de los JSON de ciudades: backend/config/cities. */
export const DEFAULT_CITIES_DIR = fileURLToPath(new URL('../config/cities', import.meta.url));

export interface Config {
  port: number;
  host: string;
  mode: AppMode;
  databaseUrl: string | null;
  redisUrl: string | null;
  allowedOrigins: string[];
  pushIntervalMs: number;
  logLevel: string;
  crowdEnabled: boolean;
  crowdTz: string;
  crowdUploadLimit: number;
  /** Fase 6: DGT 3.0 y ayuntamientos (credenciales y URLs solo del entorno / JSON de ciudad). */
  official: OfficialConfig;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const e = schema.parse(env);
  const mode: AppMode = e.APP_MODE ?? (e.NODE_ENV === 'production' ? 'production' : 'development');
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: e.CROWD_TZ });
  } catch {
    throw new Error('CROWD_TZ no es una zona horaria válida: ' + e.CROWD_TZ);
  }
  const allowedOrigins = e.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  if (mode === 'production' && allowedOrigins.length === 0) {
    throw new Error('En producción hay que fijar ALLOWED_ORIGINS (orígenes de la PWA).');
  }
  return {
    port: e.PORT,
    host: e.HOST,
    mode,
    databaseUrl: e.DATABASE_URL || null,
    redisUrl: e.REDIS_URL || null,
    allowedOrigins,
    pushIntervalMs: e.PUSH_INTERVAL_MS,
    logLevel: e.LOG_LEVEL,
    crowdEnabled: e.CROWD_ENABLED === '1',
    crowdTz: e.CROWD_TZ,
    crowdUploadLimit: e.CROWD_UPLOAD_LIMIT,
    official: officialConfigFromEnv(env, mode, e.MUNICIPAL_CITIES_DIR || DEFAULT_CITIES_DIR),
  };
}
