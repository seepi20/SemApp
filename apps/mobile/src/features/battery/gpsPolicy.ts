/**
 * Frecuencia del GPS según la velocidad (Fase 8, batería).
 *
 * - `activo`: en marcha o navegando. GPS de navegación a 1 Hz y acelerómetro
 *   a 20 Hz: lo que necesita el filtro de Kalman para el velocímetro y el
 *   giro a giro. Navegando no se baja nunca (en un semáforo en rojo hay que
 *   detectar el arranque al instante).
 * - `reposo`: sin ruta y parado más de `REST_AFTER_MS` (aparcado, o el móvil
 *   en la mesa). GPS menos preciso cada 3 s y acelerómetro a 5 Hz. En cuanto
 *   la velocidad pasa de `MOVING_KMH` se vuelve a `activo`.
 *
 * Qué hace cada plataforma con esto:
 * - Android: respeta el intervalo (3 s) y la precisión.
 * - iOS: ignora el intervalo, pero baja la precisión (menos consumo del chip).
 * - Web: solo hay "alta precisión" sí/no; el navegador decide el ritmo.
 */
export type GpsMode = 'activo' | 'reposo';

export interface GpsProfile {
  mode: GpsMode;
  /** 'navigation' = Accuracy.BestForNavigation; 'high' = Accuracy.High. */
  accuracy: 'navigation' | 'high';
  /** Intervalo pedido al GPS (solo Android lo respeta). */
  timeIntervalMs: number;
  /** Acelerómetro. */
  motionIntervalMs: number;
  /** Cada cuánto se publica la velocidad en pantalla. */
  publishMs: number;
  /** Hueco normal entre lecturas: el velocímetro no marca "señal débil" antes. */
  expectedGapMs: number;
}

export const GPS_PROFILES: Record<GpsMode, GpsProfile> = {
  activo: {
    mode: 'activo',
    accuracy: 'navigation',
    timeIntervalMs: 1000,
    motionIntervalMs: 50,
    publishMs: 200,
    expectedGapMs: 1000,
  },
  reposo: {
    mode: 'reposo',
    accuracy: 'high',
    timeIntervalMs: 3000,
    motionIntervalMs: 200,
    publishMs: 1000,
    expectedGapMs: 3000,
  },
};

/** Parado (≤ MOVING_KMH) y sin ruta durante esto → reposo. */
export const REST_AFTER_MS = 60_000;
/** Por encima de esto se considera en marcha. */
export const MOVING_KMH = 5;

export class GpsModePolicy {
  private stillSince: number | null = null;
  private current: GpsMode = 'activo';

  get mode(): GpsMode {
    return this.current;
  }

  /**
   * Llamar con cada lectura publicada.
   * @param kmh velocidad filtrada (null = sin dato)
   * @param navigating hay una ruta en curso
   */
  update(now: number, kmh: number | null, navigating: boolean): GpsMode {
    if (navigating || (kmh !== null && kmh > MOVING_KMH)) {
      this.stillSince = null;
      this.current = 'activo';
      return this.current;
    }
    if (this.stillSince === null) this.stillSince = now;
    if (now - this.stillSince >= REST_AFTER_MS) this.current = 'reposo';
    return this.current;
  }

  reset(): void {
    this.stillSince = null;
    this.current = 'activo';
  }
}
