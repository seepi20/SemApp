/**
 * Sincronización del reloj del móvil con el del servidor (estilo NTP).
 *
 * Por cada ping: t0 = móvil envía, t1 = servidor recibe, t2 = servidor responde,
 * t3 = móvil recibe.
 *   desfase = ((t1 − t0) + (t2 − t3)) / 2     (servidor − móvil)
 *   ida y vuelta = (t3 − t0) − (t2 − t1)
 * Se queda con la muestra de menor ida y vuelta de las últimas N: es la menos
 * afectada por la red. Todas las cuentas atrás usan now() = hora del servidor.
 */
export interface ClockSample {
  offset: number;
  rtt: number;
  at: number;
}

export function computeSample(t0: number, t1: number, t2: number, t3: number): ClockSample {
  return { offset: (t1 - t0 + (t2 - t3)) / 2, rtt: Math.max(0, t3 - t0 - (t2 - t1)), at: t3 };
}

export class ClockSync {
  private samples: ClockSample[] = [];

  constructor(
    private readonly maxSamples = 8,
    /** Muestras con ida y vuelta mayor que esto se descartan (red muy lenta). */
    private readonly maxRtt = 5000,
  ) {}

  /** Añade una muestra. Devuelve false si se descartó. */
  add(t0: number, t1: number, t2: number, t3: number): boolean {
    if (![t0, t1, t2, t3].every(Number.isFinite) || t3 < t0) return false;
    const s = computeSample(t0, t1, t2, t3);
    if (s.rtt > this.maxRtt) return false;
    this.samples.push(s);
    if (this.samples.length > this.maxSamples) this.samples.shift();
    return true;
  }

  get synced(): boolean {
    return this.samples.length > 0;
  }

  /** Desfase servidor − móvil en ms (0 si aún no hay muestras). */
  get offset(): number {
    const best = this.best();
    return best ? best.offset : 0;
  }

  get rtt(): number | null {
    return this.best()?.rtt ?? null;
  }

  /** Hora del servidor ahora mismo. */
  now(localNow: number = Date.now()): number {
    return localNow + this.offset;
  }

  reset(): void {
    this.samples = [];
  }

  private best(): ClockSample | null {
    let best: ClockSample | null = null;
    for (const s of this.samples) if (!best || s.rtt < best.rtt) best = s;
    return best;
  }
}
