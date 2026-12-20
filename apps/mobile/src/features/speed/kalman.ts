/**
 * Filtro de Kalman 1D de aceleración constante.
 * Estado x = [v (m/s), a (m/s²)]. Medidas: velocidad Doppler del GPS y,
 * cuando el eje longitudinal está calibrado, aceleración del acelerómetro.
 */
export interface KalmanOptions {
  /** Densidad espectral del ruido de sacudida (jerk), (m/s³)²/Hz. */
  jerkNoise: number;
  initialSpeedVar: number;
  initialAccelVar: number;
}

/**
 * jerkNoise = 2 elegido midiendo el error frente a la verdad en 3 trazas
 * sintéticas urbanas (q de 0,1 a 2). Error medio: ~0,73 m/s solo GPS y
 * ~0,57 m/s con el acelerómetro calibrado. Revisar con trazas reales.
 */
export const DEFAULT_KALMAN: KalmanOptions = {
  jerkNoise: 2.0,
  initialSpeedVar: 25,
  initialAccelVar: 4,
};

export class SpeedKalman {
  private v = 0;
  private a = 0;
  // Covarianza P = [[p00, p01], [p01, p11]] (simétrica)
  private p00: number;
  private p01 = 0;
  private p11: number;
  private initialized = false;

  constructor(private readonly opts: KalmanOptions = DEFAULT_KALMAN) {
    this.p00 = opts.initialSpeedVar;
    this.p11 = opts.initialAccelVar;
  }

  get isInitialized(): boolean {
    return this.initialized;
  }

  get speed(): number {
    return this.v;
  }

  get accel(): number {
    return this.a;
  }

  get speedVariance(): number {
    return this.p00;
  }

  reset(): void {
    this.v = 0;
    this.a = 0;
    this.p00 = this.opts.initialSpeedVar;
    this.p01 = 0;
    this.p11 = this.opts.initialAccelVar;
    this.initialized = false;
  }

  /** Avanza el estado dt segundos. */
  predict(dt: number): void {
    if (!this.initialized || dt <= 0) return;
    const q = this.opts.jerkNoise;
    const dt2 = dt * dt;
    const dt3 = dt2 * dt;

    this.v = this.v + this.a * dt;
    if (this.v < 0) {
      // Un coche no va marcha atrás a efectos de velocímetro: frena hasta 0.
      this.v = 0;
      if (this.a < 0) this.a = 0;
    }

    // P = F P Fᵀ + Q, con F = [[1, dt], [0, 1]]
    const p00 = this.p00 + 2 * dt * this.p01 + dt2 * this.p11 + (q * dt3) / 3;
    const p01 = this.p01 + dt * this.p11 + (q * dt2) / 2;
    const p11 = this.p11 + q * dt;
    this.p00 = p00;
    this.p01 = p01;
    this.p11 = p11;
  }

  /** Medida de velocidad (m/s) con varianza r (m/s)². */
  updateSpeed(z: number, r: number): void {
    if (!this.initialized) {
      this.v = Math.max(0, z);
      this.a = 0;
      this.p00 = r;
      this.p01 = 0;
      this.p11 = this.opts.initialAccelVar;
      this.initialized = true;
      return;
    }
    const s = this.p00 + r;
    const k0 = this.p00 / s;
    const k1 = this.p01 / s;
    const y = z - this.v;
    this.v += k0 * y;
    this.a += k1 * y;
    const p00 = (1 - k0) * this.p00;
    const p01 = (1 - k0) * this.p01;
    const p11 = this.p11 - k1 * this.p01;
    this.p00 = p00;
    this.p01 = p01;
    this.p11 = p11;
    if (this.v < 0) this.v = 0;
  }

  /** Medida de aceleración longitudinal (m/s²) con varianza r. */
  updateAccel(z: number, r: number): void {
    if (!this.initialized) return;
    const s = this.p11 + r;
    const k0 = this.p01 / s;
    const k1 = this.p11 / s;
    const y = z - this.a;
    this.v += k0 * y;
    this.a += k1 * y;
    const p00 = this.p00 - k0 * this.p01;
    const p01 = (1 - k1) * this.p01;
    const p11 = (1 - k1) * this.p11;
    this.p00 = p00;
    this.p01 = p01;
    this.p11 = p11;
    if (this.v < 0) this.v = 0;
  }
}
