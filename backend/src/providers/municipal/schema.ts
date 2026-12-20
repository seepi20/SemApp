import { z } from 'zod';
import { simpleIntersectionSchema } from '../official/topology';

/**
 * Esquema del JSON de cada ayuntamiento (config/cities/<id>.json).
 *
 * Claves y contraseñas NUNCA van en el JSON: solo el NOMBRE de la variable de
 * entorno que las contiene (`tokenEnv`, `passwordEnv`…). La URL puede ir en el
 * JSON (`url`) o, si es privada, en una variable (`urlEnv`).
 */

/** Nombre de variable de entorno (MAYÚSCULAS, dígitos y _). */
const envName = z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'nombre de variable de entorno en MAYÚSCULAS');
/** Ruta dentro del JSON con puntos ("data.cruces"); "" = la raíz. */
const path = z.string().regex(/^$|^[A-Za-z0-9_$-]+(\.[A-Za-z0-9_$-]+)*$/, 'ruta con puntos, p. ej. "data.items"');

const endpoint = {
  url: z.string().url().optional(),
  urlEnv: envName.optional(),
};
const oneUrl = (o: { url?: string; urlEnv?: string }) => (o.url === undefined) !== (o.urlEnv === undefined);
const oneUrlMsg = { message: 'indica url o urlEnv (uno de los dos)' };

export const authSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }).strict(),
  /** Authorization: Bearer <token>. */
  z.object({ type: z.literal('bearer'), tokenEnv: envName }).strict(),
  /** Cabecera propia, p. ej. X-Api-Key. */
  z.object({ type: z.literal('header'), header: z.string().regex(/^[A-Za-z0-9-]+$/), valueEnv: envName }).strict(),
  /** Usuario y contraseña: HTTP Basic en REST/WS, usuario/contraseña en MQTT. */
  z.object({ type: z.literal('basic'), userEnv: envName, passwordEnv: envName }).strict(),
]);

export const transportSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('rest'),
      ...endpoint,
      /** Cada cuánto se pide el feed (≤ 1000 ms para no rozar los 3 s de caducidad). */
      pollMs: z.number().int().min(250).max(60_000).default(1000),
      timeoutMs: z.number().int().min(250).max(30_000).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('mqtt'),
      ...endpoint,
      topics: z.array(z.string().min(1)).min(1),
      clientIdEnv: envName.optional(),
      reconnectMs: z.number().int().min(100).max(120_000).default(5000),
    })
    .strict(),
  z
    .object({
      type: z.literal('websocket'),
      ...endpoint,
      /** Se manda tal cual al abrir (suscripción que pida el ayuntamiento). Sin secretos. */
      subscribeMessage: z.unknown().optional(),
      reconnectMs: z.number().int().min(100).max(120_000).default(2000),
    })
    .strict(),
]);

const colorEnum = z.enum(['green', 'amber', 'red', 'unknown']);
const timeUnit = z.enum(['epoch_ms', 'epoch_s', 'iso', 'seconds_left', 'tenths_left']);

/** Feed con campos propios: dónde está cada dato y cómo se lee. */
export const fieldsFormatSchema = z
  .object({
    type: z.literal('fields'),
    /** Dónde está la lista de grupos semafóricos ("" = el mensaje es la lista o un solo elemento). */
    itemsPath: path.default(''),
    intersectionId: path,
    signalGroup: path,
    state: path,
    /** Valor del feed → color. Lo que no esté aquí se trata como 'unknown' (nunca se adivina). */
    stateMap: z.record(z.string(), colorEnum).refine((m) => Object.keys(m).length > 0, 'stateMap vacío'),
    /** Fin probable de la fase. Si el feed solo da un fin exacto, va aquí y sin min/max. */
    likelyEndTime: path,
    minEndTime: path.optional(),
    maxEndTime: path.optional(),
    timeUnit,
    /** Hora a la que el ayuntamiento generó el dato (para la caducidad de 3 s). */
    timestamp: path.optional(),
    timestampUnit: z.enum(['epoch_ms', 'epoch_s', 'iso']).optional(),
  })
  .strict();

export const formatSchema = z.discriminatedUnion('type', [z.object({ type: z.literal('j2735') }).strict(), fieldsFormatSchema]);

export const topologySchema = z.discriminatedUnion('source', [
  /** Cruces escritos en el JSON (rumbo de llegada de cada brazo y sus grupos). */
  z.object({ source: z.literal('inline'), intersections: z.array(simpleIntersectionSchema).min(1) }).strict(),
  /** El ayuntamiento sirve la topología (MAP J2735 o formato simple) por REST. */
  z
    .object({
      source: z.literal('rest'),
      ...endpoint,
      refreshMin: z.number().int().min(1).max(24 * 60).default(60),
    })
    .strict(),
  /** La topología llega por el mismo canal en tiempo real (mensajes MAP J2735). */
  z.object({ source: z.literal('feed') }).strict(),
]);

export const citySchema = z
  .object({
    $schema: z.string().optional(),
    /** Identificador corto: minúsculas, dígitos y guiones. */
    id: z.string().regex(/^[a-z0-9-]{2,40}$/),
    name: z.string().min(1),
    enabled: z.boolean().default(true),
    /** Referencia del convenio (para saber de dónde salen los datos). */
    agreement: z.string().optional(),
    auth: authSchema.default({ type: 'none' }),
    transport: transportSchema,
    format: formatSchema,
    topology: topologySchema,
  })
  .strict()
  .superRefine((c, ctx) => {
    if (!oneUrl(c.transport)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['transport'], ...oneUrlMsg });
    if (c.topology.source === 'rest' && !oneUrl(c.topology)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['topology'], ...oneUrlMsg });
    if (c.topology.source === 'feed' && c.format.type !== 'j2735') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['topology'], message: 'topology.source "feed" solo vale con format "j2735" (mensajes MAP)' });
    }
  });

export type CityConfig = z.infer<typeof citySchema>;
export type FieldsFormat = z.infer<typeof fieldsFormatSchema>;
export type CityAuth = z.infer<typeof authSchema>;
