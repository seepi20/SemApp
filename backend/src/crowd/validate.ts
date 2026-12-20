import { z } from 'zod';
import {
  CROWD_API_VERSION,
  MAX_CROSSINGS_PER_UPLOAD,
  MAX_MARKS_PER_UPLOAD,
  MAX_POINTS_PER_UPLOAD,
  MAX_SIGNALS_PER_UPLOAD,
  type TraceUpload,
} from '@semapp/shared';

const lat = z.number().finite().min(-90).max(90);
const lon = z.number().finite().min(-180).max(180);
const time = z.number().finite().min(1_500_000_000_000).max(4_000_000_000_000);
const heading = z.number().finite().min(0).max(360);
const color = z.enum(['green', 'amber', 'red', 'unknown']);

const point = z.object({
  t: time,
  lat,
  lon,
  speed: z.number().finite().min(0).max(90).nullable(),
  heading: heading.nullable(),
  accuracy: z.number().finite().min(0).max(10_000).nullable(),
}).strict();

const signal = z.object({ id: z.string().min(1).max(64), lat, lon }).strict();

const crossing = z.object({
  signalId: z.string().min(1).max(64),
  lat,
  lon,
  approachHeading: heading,
  t: time,
  predicted: color,
  source: z.enum(['official', 'estimate', 'mock', 'none']),
  observed: z.enum(['stopped', 'passed']),
}).strict();

const mark = z.object({
  signalId: z.string().min(1).max(64),
  lat,
  lon,
  approachHeading: heading,
  t: time,
  kind: z.enum(['green', 'off', 'missing']),
}).strict();

/**
 * Esquema de POST /crowd/traces. `.strict()`: cualquier campo de más (un id de
 * usuario, un correo…) hace que se rechace la subida entera; así nunca se
 * guarda nada que no esté previsto.
 */
export const traceUploadSchema = z.object({
  v: z.literal(CROWD_API_VERSION),
  tripId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  seq: z.number().int().min(0).max(10_000),
  final: z.boolean(),
  sentAt: time,
  points: z.array(point).max(MAX_POINTS_PER_UPLOAD),
  signals: z.array(signal).max(MAX_SIGNALS_PER_UPLOAD),
  crossings: z.array(crossing).max(MAX_CROSSINGS_PER_UPLOAD),
  marks: z.array(mark).max(MAX_MARKS_PER_UPLOAD).optional(),
}).strict();

export function parseTraceUpload(body: unknown): { ok: true; data: TraceUpload } | { ok: false; error: string } {
  const r = traceUploadSchema.safeParse(body);
  if (r.success) return { ok: true, data: r.data as TraceUpload };
  const first = r.error.issues[0];
  return { ok: false, error: `${first?.path.join('.') || 'body'}: ${first?.message ?? 'no válido'}` };
}
