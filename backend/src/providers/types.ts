import type { SignalColor, SignalSource } from '@semapp/shared';

/** Una aproximación concreta de un semáforo, tal como la guarda el catálogo. */
export interface Approach {
  approachId: string;
  signalId: string;
  lat: number;
  lon: number;
  heading: number;
}

/** Lo que dice un proveedor de una aproximación en un instante. */
export interface ProviderReading {
  state: Exclude<SignalColor, 'unknown'>;
  minEndTime: number;
  maxEndTime: number;
  likelyEndTime: number;
  confidence: number;
  lastUpdate: number;
}

/** Prioridades: mayor = más fiable. Oficiales (Fase 6) > colaborativo > simulador. */
export const PRIORITY = { official: 100, crowd: 50, mock: 0 } as const;

/**
 * Interfaz común de todas las fuentes. El agregador las consulta por
 * prioridad (mayor número = más fiable) y se queda, por aproximación, con la
 * primera lectura que pasa las reglas de exactitud.
 *
 * Fase 4: MockSignalProvider. Fases 5-6: DGT 3.0, ayuntamientos, colaborativo.
 */
export interface SignalProvider {
  readonly name: string;
  readonly source: SignalSource;
  readonly priority: number;
  /** Lecturas para las aproximaciones que conozca. Las que no, se omiten. */
  read(approaches: readonly Approach[], serverNow: number): Promise<Map<string, ProviderReading>>;
}
