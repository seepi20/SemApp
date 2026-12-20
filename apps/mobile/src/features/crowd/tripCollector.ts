import {
  CROWD_API_VERSION,
  MAX_CROSSINGS_PER_UPLOAD,
  MAX_MARKS_PER_UPLOAD,
  MAX_POINTS_PER_UPLOAD,
  MAX_POINT_ACCURACY_M,
  MAX_SIGNALS_PER_UPLOAD,
  distanceMeters,
  trimRange,
  type CrossingReport,
  type CrowdSignalRef,
  type SignalMark,
  type TracePoint,
  type TraceUpload,
} from '@semapp/shared';

/** Un punto por segundo como mucho. */
const MIN_INTERVAL_MS = 900;
/** Trayectos muy largos se parten (cada parte con su id y su recorte). */
export const MAX_TRIP_POINTS = 10_000;

/** Id aleatorio nuevo para cada trayecto (no se guarda en ningún sitio). */
export function randomTripId(): string {
  const bytes = new Uint8Array(16);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * Junta en memoria (solo en el móvil) los puntos de UN trayecto. Nada sale
 * hasta que el trayecto acaba: entonces se quitan los primeros y los últimos
 * 300 m (origen y destino nunca salen del móvil), los cruces y semáforos de
 * esas zonas, y se parte en trozos para subir.
 */
export class TripCollector {
  private points: TracePoint[] = [];
  private signals = new Map<string, CrowdSignalRef>();
  private crossings: CrossingReport[] = [];
  private marks: SignalMark[] = [];

  constructor(private readonly newId: () => string = randomTripId) {}

  get size(): number {
    return this.points.length;
  }

  add(p: TracePoint): void {
    if (p.accuracy !== null && p.accuracy > MAX_POINT_ACCURACY_M) return;
    const last = this.points[this.points.length - 1];
    if (last && p.t - last.t < MIN_INTERVAL_MS) return;
    this.points.push({
      t: Math.round(p.t),
      // ~1 m de resolución: suficiente para semáforos, sin precisión de más.
      lat: round(p.lat, 5),
      lon: round(p.lon, 5),
      speed: p.speed === null ? null : round(p.speed, 1),
      heading: p.heading === null ? null : Math.round(p.heading) % 360,
      accuracy: p.accuracy === null ? null : Math.round(p.accuracy),
    });
  }

  addSignals(refs: readonly CrowdSignalRef[]): void {
    for (const r of refs) if (!this.signals.has(r.id)) this.signals.set(r.id, r);
  }

  addCrossing(c: CrossingReport): void {
    this.crossings.push(c);
  }

  /** Aporte manual (apagado, no hay semáforo, se ha puesto verde). */
  addMark(m: SignalMark): void {
    this.marks.push(m);
  }

  /** Borra todo sin subir nada (consentimiento retirado, simulación…). */
  discard(): void {
    this.points = [];
    this.signals.clear();
    this.crossings = [];
    this.marks = [];
  }

  /**
   * Cierra el trayecto: recorta, filtra y devuelve los trozos a subir (vacío si
   * no queda nada tras el recorte). `sentAt` lo pone quien envía.
   */
  finish(): TraceUpload[] {
    const all = this.points;
    const signals = [...this.signals.values()];
    const crossings = this.crossings;
    const marks = this.marks;
    this.discard();
    const [a, b] = trimRange(all, 300, 300);
    const kept = all.slice(a, b);
    if (kept.length < 2) return [];
    const near = (p: { lat: number; lon: number }, m: number) => kept.some((k) => distanceMeters(k, p) <= m);
    const t0 = kept[0].t;
    const t1 = kept[kept.length - 1].t;
    const keptCrossings = crossings.filter((c) => c.t >= t0 && c.t <= t1 && near(c, 40)).slice(0, MAX_CROSSINGS_PER_UPLOAD);
    const keptSignals = signals.filter((s) => near(s, 60)).slice(0, MAX_SIGNALS_PER_UPLOAD);
    const keptMarks = marks.filter((m) => m.t >= t0 && m.t <= t1 && near(m, 60)).slice(0, MAX_MARKS_PER_UPLOAD);
    const tripId = this.newId();
    const chunks: TraceUpload[] = [];
    for (let i = 0; i < kept.length; i += MAX_POINTS_PER_UPLOAD) {
      chunks.push({
        v: CROWD_API_VERSION,
        tripId,
        seq: chunks.length,
        final: false,
        sentAt: 0,
        points: kept.slice(i, i + MAX_POINTS_PER_UPLOAD),
        signals: chunks.length === 0 ? keptSignals : [],
        crossings: chunks.length === 0 ? keptCrossings : [],
        // Solo si hay alguno: así una subida sin aportes es igual que antes.
        ...(chunks.length === 0 && keptMarks.length ? { marks: keptMarks } : {}),
      });
    }
    chunks[chunks.length - 1].final = true;
    return chunks;
  }
}
