/**
 * Fase 5: datos colaborativos (CrowdEstimateProvider).
 *
 * Privacidad (RGPD):
 * - Solo se envía algo con consentimiento explícito (Ajustes → "Compartir datos
 *   anónimos", desactivado por defecto) y se puede retirar en cualquier momento.
 * - Sin cuenta. Cada trayecto lleva un id aleatorio nuevo (rotatorio) que no se
 *   guarda con los puntos: solo sirve para juntar los trozos de un mismo viaje.
 * - Se recortan los primeros y los últimos 300 m de cada trayecto (en el móvil y
 *   otra vez en el servidor), para que no se vea de dónde sale ni adónde va.
 * - Los datos en bruto se borran a los 30 días como mucho.
 */
import { distanceMeters } from './geo';
import type { SignalColor, SignalSource } from './types';

export const CROWD_API_VERSION = 1;

/** Metros que se quitan al principio y al final de cada trayecto. */
export const TRIP_TRIM_M = 300;
/** Días que se guardan los datos en bruto (trazas, eventos y cruces). */
export const RAW_RETENTION_DAYS = 30;
/** Puntos por subida, como mucho. */
export const MAX_POINTS_PER_UPLOAD = 2000;
/** Semáforos y cruces por subida, como mucho. */
export const MAX_SIGNALS_PER_UPLOAD = 200;
export const MAX_CROSSINGS_PER_UPLOAD = 200;
/** Precisión GPS peor que esto: el punto no sirve para detectar paradas. */
export const MAX_POINT_ACCURACY_M = 30;

/** Un punto de la traza. `t` = hora del reloj del móvil al tomarlo (ms epoch). */
export interface TracePoint {
  t: number;
  lat: number;
  lon: number;
  /** m/s (Doppler o calculada). null si no hay. */
  speed: number | null;
  /** Rumbo de marcha 0-360. null si no hay. */
  heading: number | null;
  accuracy: number | null;
}

/** Semáforo de OSM que la ruta tiene cerca (público, no identifica a nadie). */
export interface CrowdSignalRef {
  id: string;
  lat: number;
  lon: number;
}

/**
 * Lo que el móvil observó al cruzar un semáforo, para validar las predicciones:
 * - observed 'stopped': paró antes de la línea → estaba en rojo al llegar.
 * - observed 'passed': lo pasó sin parar → estaba en verde (o ámbar).
 * - predicted: lo que mostraba el panel en ese momento (y de qué fuente).
 */
export interface CrossingReport {
  signalId: string;
  lat: number;
  lon: number;
  approachHeading: number;
  /** Momento evaluado (al parar, o al cruzar si no paró). Reloj del móvil. */
  t: number;
  predicted: SignalColor;
  /** Fuente de la predicción; 'none' si el panel estaba en "sin datos". */
  source: SignalSource | 'none';
  observed: 'stopped' | 'passed';
}

/**
 * Aporte manual en un semáforo sin datos (solo con el coche parado):
 * - 'green': un acompañante pulsó "Se ha puesto verde" (instante exacto del verde);
 * - 'off': semáforo apagado o en ámbar intermitente;
 * - 'missing': en ese punto no hay semáforo (error del mapa).
 */
export type SignalMarkKind = 'green' | 'off' | 'missing';

export interface SignalMark {
  signalId: string;
  lat: number;
  lon: number;
  /** Rumbo de llegada (para saber a qué aproximación se refiere). */
  approachHeading: number;
  /** Reloj del móvil al pulsar. */
  t: number;
  kind: SignalMarkKind;
}

export const MAX_MARKS_PER_UPLOAD = 50;

/** Cuerpo de POST /crowd/traces. */
export interface TraceUpload {
  v: number;
  /** Id aleatorio del trayecto (rotatorio, 16-64 caracteres [A-Za-z0-9_-]). */
  tripId: string;
  /** Número de trozo dentro del trayecto, desde 0. */
  seq: number;
  /** Último trozo: el servidor cierra el trayecto y lo procesa. */
  final: boolean;
  /** Hora del reloj del móvil al enviar (para corregir su desfase). */
  sentAt: number;
  points: TracePoint[];
  signals: CrowdSignalRef[];
  crossings: CrossingReport[];
  /** Aportes manuales (opcional: solo va si hay alguno). */
  marks?: SignalMark[];
}

export interface TraceUploadResult {
  ok: true;
  accepted: { points: number; crossings: number };
}

/** Saltos más cortos que esto no suman distancia (ruido del GPS con el coche parado). */
const JITTER_M = 10;

/**
 * Distancia recorrida hasta cada punto, sin contar el temblor del GPS parado:
 * solo suma cuando el punto se aleja ≥ 10 m del último punto contado.
 */
export function pathDistances(points: readonly { lat: number; lon: number }[]): number[] {
  const n = points.length;
  const cum = new Array<number>(n);
  if (n === 0) return cum;
  cum[0] = 0;
  let anchor = points[0];
  let acc = 0;
  for (let i = 1; i < n; i++) {
    const d = distanceMeters(anchor, points[i]);
    if (d >= JITTER_M) {
      acc += d;
      anchor = points[i];
    }
    cum[i] = acc;
  }
  return cum;
}

/**
 * Índices [desde, hasta) que quedan tras quitar el principio y el final del
 * trayecto. Un punto del principio se quita mientras esté a menos de `headM`
 * recorridos desde la salida O a menos de `headM` en línea recta de ella (así
 * no se ve el origen aunque el coche haya dado vueltas a la manzana ni aunque
 * haya estado parado con el GPS temblando). Lo mismo con el final y `tailM`.
 * Si no queda nada fuera de esas zonas, no queda nada.
 */
export function trimRange(points: readonly { lat: number; lon: number }[], headM: number, tailM: number): [number, number] {
  const n = points.length;
  if (n === 0) return [0, 0];
  const cum = pathDistances(points);
  const total = cum[n - 1];
  if (total <= headM + tailM) return [0, 0];
  const first = points[0];
  const last = points[n - 1];
  let from = 0;
  while (from < n && (cum[from] < headM || distanceMeters(points[from], first) < headM)) from++;
  let to = n;
  while (to > from && (total - cum[to - 1] < tailM || distanceMeters(points[to - 1], last) < tailM)) to--;
  return from < to ? [from, to] : [0, 0];
}

export function trimEnds<T extends { lat: number; lon: number }>(points: readonly T[], headM = TRIP_TRIM_M, tailM = TRIP_TRIM_M): T[] {
  const [a, b] = trimRange(points, headM, tailM);
  return points.slice(a, b);
}

/**
 * ¿Acertó la predicción? null = no cuenta (no había predicción, o era ámbar y
 * tanto parar como pasar son correctos).
 */
export function predictionHit(predicted: SignalColor, observed: CrossingReport['observed']): boolean | null {
  if (predicted === 'green') return observed === 'passed';
  if (predicted === 'red') return observed === 'stopped';
  return null;
}
