import type { CrossingReport, SignalColor, SignalSource } from '@semapp/shared';

/** Zona antes del semáforo en la que se mira si para. */
export const WATCH_ZONE_M = 60;
const STOP_SPEED = 1.0;
const PASS_SPEED = 3.0;
/** Se da por cruzado unos metros después del nodo. */
const PAST_M = 3;

export interface WatchedSignal {
  id: string;
  /** Metros a lo largo de la ruta. */
  along: number;
  lat: number;
  lon: number;
}

export interface Prediction {
  state: SignalColor;
  source: SignalSource | 'none';
}

interface Track {
  stoppedAt: number | null;
  predictedAtStop: Prediction | null;
  minSpeed: number;
  heading: number | null;
}

/**
 * Validación continua: al cruzar cada semáforo de la ruta, compara lo que
 * mostraba el panel con lo que pasó de verdad:
 * - si paró en los últimos 60 m → estaba en rojo; vale la predicción del
 *   momento de parar;
 * - si pasó sin bajar de 3 m/s → estaba en verde; vale la predicción al cruzar;
 * - si fue despacio sin parar: no se informa;
 * - si el panel decía "sin datos": no hay nada que validar, pero se avisa con
 *   `onUnknownObserved` (ese paso es un aporte para estimar el semáforo).
 */
export class CrossingWatcher {
  private tracks = new Map<string, Track>();
  private done = new Set<string>();
  private key = '';

  /** Cambio de ruta (o de su lista de semáforos): se empieza de cero. */
  reset(): void {
    this.tracks.clear();
    this.done.clear();
    this.key = '';
  }

  update(
    signals: readonly WatchedSignal[],
    along: number,
    speed: number | null,
    heading: number | null,
    t: number,
    predict: (id: string) => Prediction,
    /** Semáforo que estaba "sin datos" y se vio con claridad (paró o pasó sin frenar): es un aporte. */
    onUnknownObserved?: (id: string, observed: CrossingReport['observed']) => void,
  ): CrossingReport[] {
    const key = signals.map((s) => s.id).join(',');
    if (key !== this.key) {
      this.reset();
      this.key = key;
    }
    const v = speed ?? 0;
    const out: CrossingReport[] = [];
    for (const s of signals) {
      if (this.done.has(s.id)) continue;
      const d = s.along - along; // > 0: aún por delante
      if (d > WATCH_ZONE_M) break; // vienen ordenados por la ruta
      let tr = this.tracks.get(s.id);
      if (d > 0) {
        if (!tr) {
          tr = { stoppedAt: null, predictedAtStop: null, minSpeed: Infinity, heading: null };
          this.tracks.set(s.id, tr);
        }
        tr.minSpeed = Math.min(tr.minSpeed, v);
        if (heading !== null && v >= 2) tr.heading = heading;
        if (v < STOP_SPEED && tr.stoppedAt === null) {
          tr.stoppedAt = t;
          tr.predictedAtStop = predict(s.id);
        }
        continue;
      }
      if (d > -PAST_M) continue;
      // Cruzado.
      this.done.add(s.id);
      this.tracks.delete(s.id);
      if (!tr || tr.heading === null) continue; // no lo vimos llegar
      let report: Omit<CrossingReport, 'signalId' | 'lat' | 'lon' | 'approachHeading'> | null = null;
      if (tr.stoppedAt !== null && tr.predictedAtStop) {
        report = { t: tr.stoppedAt, predicted: tr.predictedAtStop.state, source: tr.predictedAtStop.source, observed: 'stopped' };
      } else if (tr.minSpeed >= PASS_SPEED) {
        const p = predict(s.id);
        report = { t, predicted: p.state, source: p.source, observed: 'passed' };
      }
      if (!report) continue;
      if (report.predicted === 'unknown' || report.source === 'none') {
        // Nada que validar, pero la traza de este paso sirve para estimarlo.
        onUnknownObserved?.(s.id, report.observed);
        continue;
      }
      out.push({ signalId: s.id, lat: s.lat, lon: s.lon, approachHeading: Math.round(tr.heading) % 360, ...report });
    }
    return out;
  }
}
