/**
 * Salida y puesta del sol (algoritmo de la NOAA simplificado, el mismo que
 * usa SunCalc; error de ~1 min en latitudes normales). Sirve para el modo
 * noche automático (Fase 7). Sin red ni dependencias.
 */

const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
const J1970 = 2440588;
const J2000 = 2451545;
const J0 = 0.0009;
/** Altura del sol en la salida/puesta (refracción + radio del disco). */
const H0 = -0.833 * RAD;
const OBLIQUITY = 23.4397 * RAD;

const toDays = (ms: number) => ms / DAY_MS - 0.5 + J1970 - J2000;
const fromJulian = (j: number) => (j + 0.5 - J1970) * DAY_MS;

export interface SunTimes {
  /** Epoch ms; null en noche o día polar. */
  sunrise: number | null;
  sunset: number | null;
  /** El sol no sale ('night') o no se pone ('day') ese día. */
  polar: 'day' | 'night' | null;
}

/** Salida y puesta del día solar más cercano a `at`. */
export function sunTimes(at: Date | number, lat: number, lon: number): SunTimes {
  const ms = typeof at === 'number' ? at : at.getTime();
  const lw = -lon * RAD;
  const phi = lat * RAD;
  const d = toDays(ms);
  const n = Math.round(d - J0 - lw / (2 * Math.PI));
  const ds = J0 + lw / (2 * Math.PI) + n;
  const M = RAD * (357.5291 + 0.98560028 * ds);
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + RAD * 102.9372 + Math.PI;
  const dec = Math.asin(Math.sin(OBLIQUITY) * Math.sin(L));
  const jNoon = J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);

  const cosW = (Math.sin(H0) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
  if (cosW > 1) return { sunrise: null, sunset: null, polar: 'night' };
  if (cosW < -1) return { sunrise: null, sunset: null, polar: 'day' };
  const w = Math.acos(cosW);
  const a = J0 + (w + lw) / (2 * Math.PI) + n;
  const jSet = J2000 + a + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const jRise = jNoon - (jSet - jNoon);
  return { sunrise: fromJulian(jRise), sunset: fromJulian(jSet), polar: null };
}

/** ¿Es de noche en ese sitio y momento? (antes de la salida o después de la puesta). */
export function isNightAt(at: Date | number, lat: number, lon: number): boolean {
  const ms = typeof at === 'number' ? at : at.getTime();
  const t = sunTimes(ms, lat, lon);
  if (t.polar) return t.polar === 'night';
  return ms < (t.sunrise as number) || ms > (t.sunset as number);
}

export type ThemeSetting = 'auto' | 'day' | 'night';

/** Decide noche según el ajuste: fijo, o automático por el sol en la posición. */
export function resolveNight(setting: ThemeSetting, at: number, pos: { lat: number; lon: number }): boolean {
  if (setting === 'day') return false;
  if (setting === 'night') return true;
  return isNightAt(at, pos.lat, pos.lon);
}
