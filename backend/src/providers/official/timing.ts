/**
 * Tiempos de SAE J2735 / ETSI TS 103 301.
 *
 * - TimeMark: décimas de segundo dentro de la hora UTC en curso (0-35999).
 *   36000 = segundo intercalar, 36001 = desconocido.
 * - MinuteOfTheYear (moy) + DSecond (timeStamp, ms dentro del minuto) fechan el mensaje.
 */

const HOUR = 3_600_000;
const MINUTE = 60_000;
export const TIMEMARK_UNKNOWN = 36001;

/**
 * Convierte un TimeMark a epoch ms tomando como referencia la hora del
 * mensaje. Si cae a más de media hora de la referencia, es la hora siguiente
 * (o la anterior): el contador da la vuelta cada hora.
 */
export function timeMarkToEpoch(mark: unknown, ref: number): number | null {
  if (typeof mark !== 'number' || !Number.isInteger(mark) || mark < 0 || mark > 36000) return null;
  const hourStart = Math.floor(ref / HOUR) * HOUR;
  let t = hourStart + mark * 100;
  if (t < ref - HOUR / 2) t += HOUR;
  else if (t > ref + HOUR / 2) t -= HOUR;
  return t;
}

/** moy + timeStamp → epoch ms, eligiendo el año más cercano a la referencia. */
export function moyToEpoch(moy: unknown, dsecond: unknown, ref: number): number | null {
  if (typeof moy !== 'number' || !Number.isInteger(moy) || moy < 0 || moy > 527040) return null;
  const ms = typeof dsecond === 'number' && Number.isInteger(dsecond) && dsecond >= 0 && dsecond <= 60999 ? dsecond : 0;
  const year = new Date(ref).getUTCFullYear();
  let best: number | null = null;
  for (const y of [year - 1, year, year + 1]) {
    const t = Date.UTC(y, 0, 1) + moy * MINUTE + ms;
    if (best === null || Math.abs(t - ref) < Math.abs(best - ref)) best = t;
  }
  return best;
}
