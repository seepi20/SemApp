import { approachIdOf, inBbox, matchApproach, normalizeHeading, type Bbox, type SubscribeSignal } from '@semapp/shared';
import type { Approach } from '../providers/types';

/**
 * Catálogo de semáforos y sus aproximaciones. El cliente manda los semáforos
 * de OSM de su ruta con el rumbo por el que llega; el catálogo asocia ese rumbo
 * a una aproximación existente (±45°) o crea una nueva.
 */
export interface SignalCatalog {
  readonly kind: 'memory' | 'postgis';
  resolveApproaches(signals: readonly SubscribeSignal[]): Promise<Approach[]>;
  /** Semáforos conocidos dentro de la caja (mapa de cobertura, Fase 7), como mucho `limit`. */
  signalsInBbox(bbox: Bbox, limit: number): Promise<CatalogSignal[]>;
  close(): Promise<void>;
}

export interface CatalogSignal {
  signalId: string;
  lat: number;
  lon: number;
  approaches: Approach[];
}

export class MemoryCatalog implements SignalCatalog {
  readonly kind = 'memory' as const;
  private readonly signals = new Map<string, { lat: number; lon: number; approaches: Approach[] }>();

  async resolveApproaches(list: readonly SubscribeSignal[]): Promise<Approach[]> {
    return list.map((s) => {
      let sig = this.signals.get(s.id);
      if (!sig) {
        sig = { lat: s.lat, lon: s.lon, approaches: [] };
        this.signals.set(s.id, sig);
      }
      const heading = normalizeHeading(s.approachHeading);
      const i = matchApproach(sig.approaches.map((a) => a.heading), heading);
      if (i >= 0) return sig.approaches[i];
      const ap: Approach = { approachId: approachIdOf(s.id, heading), signalId: s.id, lat: sig.lat, lon: sig.lon, heading };
      sig.approaches.push(ap);
      return ap;
    });
  }

  async signalsInBbox(bbox: Bbox, limit: number): Promise<CatalogSignal[]> {
    const out: CatalogSignal[] = [];
    for (const [signalId, s] of this.signals) {
      if (!inBbox(bbox, s.lat, s.lon)) continue;
      out.push({ signalId, lat: s.lat, lon: s.lon, approaches: [...s.approaches] });
      if (out.length >= limit) break;
    }
    return out;
  }

  async close(): Promise<void> {}
}
