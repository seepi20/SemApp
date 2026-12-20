import type { WatchedSignal } from './crossingWatcher';

/** Hasta esta distancia antes del semáforo se considera "parado en él" (cola incluida). */
export const NEAR_M = 50;
/** Parado: por debajo de esto (m/s). */
const STOP_SPEED = 1.0;
/** Arranca: por encima de esto la tarjeta se quita (entre medias, avanzar en la cola no la quita). */
const GO_SPEED = 2.0;
/** La tarjeta sale tras estar parado al menos esto (no en cada frenazo). */
export const STOP_CARD_MS = 2000;

/**
 * ¿Está el coche parado ante un semáforo de la ruta? Devuelve su id tras
 * STOP_CARD_MS parado a ≤ NEAR_M antes de él, y lo mantiene hasta que el coche
 * arranca (> 2 m/s) o lo cruza. Sin velocidad del GPS nunca dice que sí: mejor
 * no enseñar nada que enseñarlo en marcha.
 */
export class StopDetector {
  private stoppedSince: number | null = null;
  private current: string | null = null;

  reset(): void {
    this.stoppedSince = null;
    this.current = null;
  }

  update(signals: readonly WatchedSignal[], along: number, speed: number | null, t: number): string | null {
    const next = signals.find((s) => s.along - along > -3);
    const d = next ? next.along - along : Infinity;
    if (speed === null || speed > GO_SPEED || !next || d > NEAR_M) {
      this.reset();
      return null;
    }
    if (this.current && this.current !== next.id) this.reset();
    if (speed < STOP_SPEED) {
      if (this.stoppedSince === null) this.stoppedSince = t;
      if (t - this.stoppedSince >= STOP_CARD_MS) this.current = next.id;
    }
    return this.current;
  }
}
