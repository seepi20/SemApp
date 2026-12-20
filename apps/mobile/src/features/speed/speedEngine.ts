import { AxisLearner, type Vec3 } from './axisLearner';
import { DEFAULT_KALMAN, SpeedKalman, type KalmanOptions } from './kalman';

/** Lectura de GPS tal y como llega del sistema. t en ms (reloj del móvil). */
export interface GpsSample {
  t: number;
  /** Velocidad Doppler en m/s; null si el sistema no la da. */
  speed: number | null;
  /** Precisión horizontal en metros. */
  accuracy: number | null;
}

/** Aceleración del móvil sin gravedad, en m/s². */
export interface MotionSample {
  t: number;
  accel: Vec3 | null;
}

export interface SpeedReading {
  /** m/s, o null si no hay dato fiable (nunca se inventa). */
  speed: number | null;
  weakSignal: boolean;
  accelCalibrated: boolean;
  gpsAccuracy: number | null;
}

export const MAX_ACCURACY_M = 20;
/** Tras este tiempo sin GPS válido se deja de predecir y se marca señal débil. */
export const PREDICT_HORIZON_MS = 2000;
/** Tras este tiempo sin GPS válido no se muestra velocidad. */
export const STALE_MS = 10000;
/** Por debajo de esto se muestra 0 para que el número no baile parado. */
export const STILL_SPEED = 0.5;

export function gpsSpeedVariance(accuracy: number): number {
  const sd = 0.3 + 0.04 * accuracy;
  return sd * sd;
}

export class SpeedEngine {
  private readonly kf: SpeedKalman;

  constructor(kalman: KalmanOptions = DEFAULT_KALMAN) {
    this.kf = new SpeedKalman(kalman);
  }

  private readonly axis = new AxisLearner();
  private lastStepT: number | null = null;
  private lastValidGps: { t: number; speed: number } | null = null;
  private lastAccuracy: number | null = null;
  private lastRejectedT: number | null = null;
  private accelSum = { x: 0, y: 0, z: 0 };
  private accelCount = 0;
  private horizonMs = PREDICT_HORIZON_MS;
  private staleMs = STALE_MS;

  /**
   * Fase 8: con el GPS en reposo (una lectura cada 3 s) el hueco normal es
   * mayor; sin esto el velocímetro marcaría "señal débil" entre lecturas.
   * Nunca baja de los valores por defecto.
   */
  setExpectedGap(ms: number): void {
    this.horizonMs = Math.max(PREDICT_HORIZON_MS, ms * 1.5);
    this.staleMs = Math.max(STALE_MS, ms * 3);
  }

  onGps(s: GpsSample): void {
    const valid =
      s.speed !== null &&
      Number.isFinite(s.speed) &&
      s.speed >= 0 &&
      s.accuracy !== null &&
      s.accuracy <= MAX_ACCURACY_M;

    if (!valid) {
      this.lastRejectedT = s.t;
      return;
    }
    if (this.lastValidGps && s.t <= this.lastValidGps.t) return; // fuera de orden

    const speed = s.speed as number;
    const accuracy = s.accuracy as number;

    // Pareja para aprender el eje del acelerómetro.
    if (this.lastValidGps && this.accelCount >= 3) {
      const dt = (s.t - this.lastValidGps.t) / 1000;
      if (dt >= 0.5 && dt <= 2.5) {
        const n = this.accelCount;
        this.axis.addSample(
          { x: this.accelSum.x / n, y: this.accelSum.y / n, z: this.accelSum.z / n },
          (speed - this.lastValidGps.speed) / dt,
        );
      }
    }
    this.accelSum = { x: 0, y: 0, z: 0 };
    this.accelCount = 0;

    if (this.lastStepT !== null && s.t > this.lastStepT) {
      this.kf.predict((s.t - this.lastStepT) / 1000);
    }
    this.kf.updateSpeed(speed, gpsSpeedVariance(accuracy));
    this.lastStepT = Math.max(this.lastStepT ?? s.t, s.t);
    this.lastValidGps = { t: s.t, speed };
    this.lastAccuracy = accuracy;
  }

  onMotion(m: MotionSample): void {
    if (!m.accel) return;
    const { x, y, z } = m.accel;
    if (![x, y, z].every(Number.isFinite)) return;

    this.accelSum.x += x;
    this.accelSum.y += y;
    this.accelSum.z += z;
    this.accelCount++;

    if (!this.kf.isInitialized || !this.axis.isCalibrated || !this.lastValidGps) return;
    if (m.t - this.lastValidGps.t > PREDICT_HORIZON_MS) return; // sin GPS: no extrapolar
    if (this.lastStepT === null || m.t <= this.lastStepT) return;

    this.kf.predict((m.t - this.lastStepT) / 1000);
    this.kf.updateAccel(this.axis.project(m.accel), this.axis.measurementVariance);
    this.lastStepT = m.t;
  }

  read(now: number): SpeedReading {
    const accelCalibrated = this.axis.isCalibrated;
    if (!this.kf.isInitialized || !this.lastValidGps) {
      return { speed: null, weakSignal: true, accelCalibrated, gpsAccuracy: null };
    }
    const sinceGps = now - this.lastValidGps.t;
    const rejectedAfterValid =
      this.lastRejectedT !== null && this.lastRejectedT > this.lastValidGps.t;
    const weakSignal = sinceGps > this.horizonMs || rejectedAfterValid;
    if (sinceGps > this.staleMs) {
      return { speed: null, weakSignal: true, accelCalibrated, gpsAccuracy: this.lastAccuracy };
    }
    const v = this.kf.speed;
    return {
      speed: v < STILL_SPEED ? 0 : v,
      weakSignal,
      accelCalibrated,
      gpsAccuracy: this.lastAccuracy,
    };
  }

  reset(): void {
    this.kf.reset();
    this.axis.reset();
    this.lastStepT = null;
    this.lastValidGps = null;
    this.lastAccuracy = null;
    this.lastRejectedT = null;
    this.accelSum = { x: 0, y: 0, z: 0 };
    this.accelCount = 0;
  }
}

export const msToKmh = (v: number): number => v * 3.6;
