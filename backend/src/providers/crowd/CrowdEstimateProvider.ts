import type { CrowdService } from '../../crowd/service';
import { PRIORITY, type Approach, type ProviderReading, type SignalProvider } from '../types';

/**
 * Fuente colaborativa (Fase 5): estima el color y la cuenta atrás a partir de
 * paradas y arranques de usuarios que comparten datos anónimos.
 *
 * Va por debajo de las fuentes oficiales y por encima del simulador. Solo
 * devuelve lectura cuando el modelo de la franja tiene confianza ≥ 0,6 y no
 * estamos justo en un cambio; si no, omite la aproximación (→ la siguiente
 * fuente, o 'unknown').
 */
export class CrowdEstimateProvider implements SignalProvider {
  readonly name = 'crowd';
  readonly source = 'estimate' as const;
  readonly priority = PRIORITY.crowd;

  constructor(private readonly crowd: CrowdService) {}

  async read(approaches: readonly Approach[], serverNow: number): Promise<Map<string, ProviderReading>> {
    const out = new Map<string, ProviderReading>();
    const results = await Promise.all(approaches.map((ap) => this.crowd.prediction(ap.approachId, serverNow).catch(() => null)));
    approaches.forEach((ap, i) => {
      const r = results[i];
      if (r) out.set(ap.approachId, r);
    });
    return out;
  }
}
