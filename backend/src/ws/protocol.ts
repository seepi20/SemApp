import { z } from 'zod';
import type { ClientMsg } from '@semapp/shared';

const lat = z.number().finite().min(-90).max(90);
const lon = z.number().finite().min(-180).max(180);

const subscribeSignal = z.object({
  id: z.string().min(1).max(64),
  lat,
  lon,
  approachHeading: z.number().finite(),
});

const clientMsg = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), protocol: z.number().int(), app: z.string().max(64).optional() }),
  z.object({ type: z.literal('ping'), id: z.number().int(), t0: z.number().finite() }),
  z.object({
    type: z.literal('subscribe'),
    position: z.object({ lat, lon }),
    // Tope generoso aquí; el recorte real (40) lo hace la sesión y lo avisa en `rejected`.
    signals: z.array(subscribeSignal).max(200),
  }),
  z.object({ type: z.literal('unsubscribe') }),
]);

/** Valida un mensaje del cliente. null si no es válido. */
export function parseClientMsg(raw: string): ClientMsg | null {
  if (raw.length > 64_000) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const r = clientMsg.safeParse(data);
  return r.success ? (r.data as ClientMsg) : null;
}
