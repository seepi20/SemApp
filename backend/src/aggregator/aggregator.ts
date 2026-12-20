import { applyAccuracyRules, toUnknown, type SignalApproachState, type SignalSource } from '@semapp/shared';
import type { Approach, ProviderReading, SignalProvider } from '../providers/types';

function toState(ap: Approach, r: ProviderReading | null, p: SignalProvider | null, serverNow: number): SignalApproachState {
  if (!r || !p) {
    return {
      id: ap.signalId,
      approachId: ap.approachId,
      lat: ap.lat,
      lon: ap.lon,
      approachHeading: ap.heading,
      state: 'unknown',
      minEndTime: null,
      maxEndTime: null,
      likelyEndTime: null,
      confidence: 0,
      source: 'estimate',
      lastUpdate: serverNow,
    };
  }
  return {
    id: ap.signalId,
    approachId: ap.approachId,
    lat: ap.lat,
    lon: ap.lon,
    approachHeading: ap.heading,
    state: r.state,
    minEndTime: r.minEndTime,
    maxEndTime: r.maxEndTime,
    likelyEndTime: r.likelyEndTime,
    confidence: r.confidence,
    source: p.source,
    lastUpdate: r.lastUpdate,
  };
}

/**
 * Validación continua (Fase 5): dice si una fuente acierta poco en un cruce.
 * Esa fuente, en ese cruce, se trata como 'unknown'.
 */
export interface AccuracyGate {
  isDegraded(approachId: string, source: SignalSource): boolean;
}

/**
 * Elige, por aproximación, la fuente más fiable cuyo dato pase las reglas de
 * exactitud. Si ninguna pasa, el semáforo sale 'unknown' (sin color ni tiempos):
 * nunca se rellena un hueco con un color supuesto.
 */
export class SignalAggregator {
  private readonly providers: SignalProvider[];

  constructor(
    providers: SignalProvider[],
    private readonly gate: AccuracyGate | null = null,
  ) {
    this.providers = [...providers].sort((a, b) => b.priority - a.priority);
  }

  get providerNames(): string[] {
    return this.providers.map((p) => p.name);
  }

  async resolve(approaches: readonly Approach[], serverNow: number): Promise<SignalApproachState[]> {
    const readings = await Promise.all(
      this.providers.map(async (p) => {
        try {
          return await p.read(approaches, serverNow);
        } catch {
          // Un proveedor caído no tumba a los demás.
          return new Map<string, ProviderReading>();
        }
      }),
    );
    return approaches.map((ap) => {
      let lastCandidate: SignalApproachState | null = null;
      for (let i = 0; i < this.providers.length; i++) {
        const r = readings[i].get(ap.approachId);
        if (!r) continue;
        const p = this.providers[i];
        const candidate = toState(ap, r, p, serverNow);
        // Fuente con poca precisión validada en este cruce → unknown (pasa a la siguiente).
        const degraded = this.gate?.isDegraded(ap.approachId, p.source) ?? false;
        const checked = degraded ? toUnknown(candidate) : applyAccuracyRules(candidate, serverNow);
        if (checked.state !== 'unknown') return checked;
        lastCandidate ??= checked;
      }
      // Se informa de qué fuente había (aunque no valga) para depurar; sin color.
      return lastCandidate ?? toState(ap, null, null, serverNow);
    });
  }
}
