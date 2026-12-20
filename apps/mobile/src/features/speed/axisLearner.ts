/**
 * Aprende el eje "hacia delante" del coche en el sistema de coordenadas del
 * móvil, que puede ir en cualquier postura en el soporte.
 *
 * Modelo: dv/dt (GPS) ≈ w · ā, donde ā es la aceleración media del móvil sin
 * gravedad en el mismo intervalo. Se resuelve w con mínimos cuadrados
 * recursivos (RLS) con olvido, así se adapta si el móvil se recoloca.
 * Mientras el ajuste no sea fiable, `isCalibrated` es false y el filtro de
 * Kalman ignora el acelerómetro: nunca se inventa aceleración.
 */
export type Vec3 = { x: number; y: number; z: number };

export interface AxisLearnerOptions {
  forgetting: number;
  minSamples: number;
  minExcitation: number;
  minR2: number;
}

export const DEFAULT_AXIS: AxisLearnerOptions = {
  forgetting: 0.97,
  minSamples: 15,
  minExcitation: 6,
  minR2: 0.5,
};

const EWMA = 0.08;
const EXCITED_EWMA = 0.15;

export class AxisLearner {
  private w = [0, 0, 0];
  private P = [
    [100, 0, 0],
    [0, 100, 0],
    [0, 0, 100],
  ];
  private samples = 0;
  private excitation = 0;
  /** Residuo de todas las muestras (incluye el ruido del dv/dt del GPS). */
  private residualVar = 1;
  /**
   * R² solo con muestras con aceleración real: en crucero no hay señal y el
   * R² no dice nada. Si el móvil se mueve en el soporte, al acelerar o
   * frenar la predicción falla y el R² cae.
   */
  private excitedResVar = 1;
  private excitedTargetVar = 1;

  constructor(private readonly opts: AxisLearnerOptions = DEFAULT_AXIS) {}

  reset(): void {
    this.w = [0, 0, 0];
    this.P = [
      [100, 0, 0],
      [0, 100, 0],
      [0, 0, 100],
    ];
    this.samples = 0;
    this.excitation = 0;
    this.residualVar = 1;
    this.excitedResVar = 1;
    this.excitedTargetVar = 1;
  }

  /** Añade una pareja (aceleración media del móvil, dv/dt del GPS). */
  addSample(meanDeviceAccel: Vec3, gpsAccel: number): void {
    const x = [meanDeviceAccel.x, meanDeviceAccel.y, meanDeviceAccel.z];
    if (!x.every(Number.isFinite) || !Number.isFinite(gpsAccel)) return;
    // Aceleraciones físicamente imposibles en un turismo: dato malo.
    if (Math.abs(gpsAccel) > 12) return;

    const lambda = this.opts.forgetting;
    const P = this.P;
    const Px = [
      P[0][0] * x[0] + P[0][1] * x[1] + P[0][2] * x[2],
      P[1][0] * x[0] + P[1][1] * x[1] + P[1][2] * x[2],
      P[2][0] * x[0] + P[2][1] * x[1] + P[2][2] * x[2],
    ];
    const denom = lambda + x[0] * Px[0] + x[1] * Px[1] + x[2] * Px[2];
    const k = [Px[0] / denom, Px[1] / denom, Px[2] / denom];
    const predicted = this.w[0] * x[0] + this.w[1] * x[1] + this.w[2] * x[2];
    const e = gpsAccel - predicted;

    // Calidad: residuo a priori.
    this.residualVar = (1 - EWMA) * this.residualVar + EWMA * e * e;
    if (Math.abs(gpsAccel) > 0.8 || Math.abs(predicted) > 0.8) {
      this.excitedResVar = (1 - EXCITED_EWMA) * this.excitedResVar + EXCITED_EWMA * e * e;
      this.excitedTargetVar =
        (1 - EXCITED_EWMA) * this.excitedTargetVar + EXCITED_EWMA * gpsAccel * gpsAccel;
    }

    for (let i = 0; i < 3; i++) this.w[i] += k[i] * e;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        P[i][j] = (P[i][j] - k[i] * Px[j]) / lambda;
      }
    }
    // Evita que P crezca sin límite cuando no hay excitación (coche parado).
    for (let i = 0; i < 3; i++) P[i][i] = Math.min(P[i][i], 1000);

    this.samples++;
    if (Math.abs(gpsAccel) > 0.5) this.excitation = Math.min(this.excitation + 1, 1000);
  }

  get r2(): number {
    if (this.excitedTargetVar < 1e-6) return 0;
    return 1 - this.excitedResVar / this.excitedTargetVar;
  }

  get gain(): number {
    return Math.hypot(this.w[0], this.w[1], this.w[2]);
  }

  get isCalibrated(): boolean {
    const g = this.gain;
    return (
      this.samples >= this.opts.minSamples &&
      this.excitation >= this.opts.minExcitation &&
      this.r2 >= this.opts.minR2 &&
      this.residualVar < 1.0 &&
      g > 0.5 &&
      g < 1.6
    );
  }

  /** Aceleración longitudinal estimada a partir de una muestra del sensor. */
  project(deviceAccel: Vec3): number {
    return this.w[0] * deviceAccel.x + this.w[1] * deviceAccel.y + this.w[2] * deviceAccel.z;
  }

  /** Varianza de la medida proyectada, para el Kalman. */
  get measurementVariance(): number {
    return Math.max(0.15, this.residualVar);
  }
}
