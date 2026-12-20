import {
  MAX_POINT_ACCURACY_M,
  MIN_ESTIMATE_CONFIDENCE,
  RAW_RETENTION_DAYS,
  distanceMeters,
  predictionHit,
  trimEnds,
  type CrowdSignalRef,
  type CrossingReport,
  type SignalSource,
  type TracePoint,
  type TraceUpload,
} from '@semapp/shared';
import type { ProviderReading } from '../providers/types';
import type { SignalCatalog } from '../store/catalog';
import { AccuracyTable } from './accuracy';
import { detectPasses } from './detect';
import { estimateCycle, LOOKBACK_MS, predictAt, type CycleModel } from './estimator';
import { slotOf } from './time';
import type { CrowdEvent, CrowdStore, StoredCrossing } from './types';

const DAY = 86_400_000;
/** Un trayecto sin trozos nuevos durante esto se cierra y se procesa. */
export const TRIP_IDLE_MS = 20 * 60_000;
export const MAX_OPEN_TRIPS = 5000;
export const MAX_POINTS_PER_TRIP = 20_000;
/** El reloj del móvil puede ir mal, pero no tanto. */
export const MAX_CLOCK_OFFSET_MS = DAY;
/** Los modelos se recalculan como mucho cada… (o en cuanto llegan eventos nuevos). */
export const MODEL_TTL_MS = 5 * 60_000;

interface OpenTrip {
  points: TracePoint[];
  signals: Map<string, CrowdSignalRef>;
  crossings: CrossingReport[];
  nextSeq: number;
  lastSeen: number;
}

export interface CrowdServiceOptions {
  store: CrowdStore;
  catalog: SignalCatalog;
  now: () => number;
  /** Zona horaria de las franjas (la de la ciudad). */
  tz: string;
}

export type IngestResult =
  | { ok: true; accepted: { points: number; crossings: number }; duplicate?: boolean }
  | { ok: false; status: number; error: string };

interface CachedModel {
  slotKey: string;
  at: number;
  model: Promise<CycleModel | null>;
}

/**
 * Fase 5: recibe trazas anónimas, las junta por trayecto, recorta 300 m por
 * cada extremo, detecta paradas/arranques junto a cada semáforo, guarda los
 * eventos y mantiene un modelo de ciclo por aproximación y franja horaria.
 * También lleva la precisión de cada fuente en cada cruce.
 */
export class CrowdService {
  readonly accuracy = new AccuracyTable();
  private readonly trips = new Map<string, OpenTrip>();
  /** Trayectos ya cerrados (para que un reintento del último trozo no abra otro). */
  private readonly closed = new Map<string, number>();
  private readonly models = new Map<string, CachedModel>();

  constructor(private readonly o: CrowdServiceOptions) {}

  get tz(): string {
    return this.o.tz;
  }

  get openTrips(): number {
    return this.trips.size;
  }

  /** Una subida ya validada. `receivedAt` = hora del servidor al recibirla. */
  async ingest(u: TraceUpload, receivedAt: number): Promise<IngestResult> {
    const offset = receivedAt - u.sentAt;
    if (Math.abs(offset) > MAX_CLOCK_OFFSET_MS) return { ok: false, status: 400, error: 'reloj del móvil fuera de rango' };

    if (this.closed.has(u.tripId)) return { ok: true, accepted: { points: 0, crossings: 0 }, duplicate: true };
    let trip = this.trips.get(u.tripId);
    if (!trip) {
      if (this.trips.size >= MAX_OPEN_TRIPS) await this.closeOldest();
      trip = { points: [], signals: new Map(), crossings: [], nextSeq: 0, lastSeen: receivedAt };
      this.trips.set(u.tripId, trip);
    }
    // Reintento de un trozo ya recibido: se confirma sin duplicar.
    if (u.seq < trip.nextSeq) return { ok: true, accepted: { points: 0, crossings: 0 }, duplicate: true };

    const pts = u.points
      .filter((p) => p.accuracy === null || p.accuracy <= MAX_POINT_ACCURACY_M)
      .map((p) => ({ ...p, t: p.t + offset }));
    const room = Math.max(0, MAX_POINTS_PER_TRIP - trip.points.length);
    trip.points.push(...pts.slice(0, room));
    for (const s of u.signals) trip.signals.set(s.id, s);
    trip.crossings.push(...u.crossings.map((c) => ({ ...c, t: c.t + offset })));
    trip.nextSeq = u.seq + 1;
    trip.lastSeen = receivedAt;

    if (u.final) {
      this.trips.delete(u.tripId);
      this.markClosed(u.tripId, receivedAt);
      await this.processTrip(trip, receivedAt);
    }
    return { ok: true, accepted: { points: Math.min(pts.length, room), crossings: u.crossings.length } };
  }

  /** Cierra los trayectos abandonados y borra lo que tenga más de 30 días. */
  async maintenance(now = this.o.now()): Promise<void> {
    for (const [id, trip] of this.trips) {
      if (now - trip.lastSeen > TRIP_IDLE_MS) {
        this.trips.delete(id);
        this.markClosed(id, now);
        await this.processTrip(trip, now);
      }
    }
    for (const [id, at] of this.closed) if (now - at > TRIP_IDLE_MS) this.closed.delete(id);
    await this.o.store.purge(now - RAW_RETENTION_DAYS * DAY);
    await this.refreshAccuracy(now);
  }

  private markClosed(id: string, at: number): void {
    this.closed.set(id, at);
    if (this.closed.size > MAX_OPEN_TRIPS) this.closed.delete(this.closed.keys().next().value as string);
  }

  private async closeOldest(): Promise<void> {
    let oldestId: string | null = null;
    let oldest = Infinity;
    for (const [id, t] of this.trips) if (t.lastSeen < oldest) (oldest = t.lastSeen), (oldestId = id);
    if (oldestId) {
      const trip = this.trips.get(oldestId)!;
      this.trips.delete(oldestId);
      this.markClosed(oldestId, this.o.now());
      await this.processTrip(trip, this.o.now());
    }
  }

  /** Recorta, guarda, detecta y valida un trayecto completo. */
  private async processTrip(trip: OpenTrip, now: number): Promise<void> {
    const sorted = [...trip.points].sort((a, b) => a.t - b.t).filter((p, i, a) => i === 0 || p.t > a[i - 1].t);
    // Segundo recorte (el móvil ya quitó 300 m por cada lado): defensa por si no lo hizo.
    const pts = trimEnds(sorted);
    if (pts.length < 2) return;
    await this.o.store.saveTrace({ receivedAt: now, points: pts });

    const signals = [...trip.signals.values()];
    const passes = detectPasses(pts, signals);
    if (passes.length) {
      const aps = await this.o.catalog.resolveApproaches(
        passes.map((p) => ({ id: p.signalId, lat: p.lat, lon: p.lon, approachHeading: p.approachHeading })),
      );
      const events: CrowdEvent[] = [];
      passes.forEach((p, i) => {
        for (const e of p.events) events.push({ approachId: aps[i].approachId, kind: e.kind, t: e.t });
      });
      await this.o.store.addEvents(events);
      for (const e of events) this.models.delete(e.approachId);
    }

    // Cruces informados: solo los que caen en la parte que queda tras el recorte.
    const t0 = pts[0].t - 5000;
    const t1 = pts[pts.length - 1].t + 5000;
    const kept = trip.crossings.filter((c) => {
      if (c.t < t0 || c.t > t1 || c.source === 'none') return false;
      if (predictionHit(c.predicted, c.observed) === null) return false;
      return pts.some((p) => distanceMeters(p, c) <= 40);
    });
    if (kept.length) {
      const aps = await this.o.catalog.resolveApproaches(
        kept.map((c) => ({ id: c.signalId, lat: c.lat, lon: c.lon, approachHeading: c.approachHeading })),
      );
      const rows: StoredCrossing[] = kept.map((c, i) => ({
        approachId: aps[i].approachId,
        signalId: c.signalId,
        source: c.source as SignalSource,
        hit: predictionHit(c.predicted, c.observed) === true,
        t: c.t,
      }));
      await this.o.store.addCrossings(rows);
      await this.refreshAccuracy(now);
    }
  }

  async refreshAccuracy(now = this.o.now()): Promise<void> {
    this.accuracy.rebuild(await this.o.store.crossingsSince(now - RAW_RETENTION_DAYS * DAY));
  }

  /** ¿Hay estimación usable (confianza ≥ 0,6) para esta aproximación ahora? (mapa de cobertura) */
  async hasEstimate(approachId: string, now: number): Promise<boolean> {
    const m = await this.modelFor(approachId, now).catch(() => null);
    return !!m && m.confidence >= MIN_ESTIMATE_CONFIDENCE;
  }

  /** Modelo vigente de una aproximación para la franja de `now` (con caché). */
  modelFor(approachId: string, now: number): Promise<CycleModel | null> {
    const slot = slotOf(now, this.o.tz);
    const c = this.models.get(approachId);
    if (c && c.slotKey === slot.key && now - c.at < MODEL_TTL_MS) return c.model;
    const model = this.computeModel(approachId, now);
    this.models.set(approachId, { slotKey: slot.key, at: now, model });
    model.catch(() => this.models.delete(approachId));
    if (this.models.size > 100_000) this.models.delete(this.models.keys().next().value as string);
    return model;
  }

  private async computeModel(approachId: string, now: number): Promise<CycleModel | null> {
    const tz = this.o.tz;
    const slot = slotOf(now, tz);
    const events = await this.o.store.eventsFor(approachId, now - LOOKBACK_MS);
    const withSlot = events.map((e) => ({ e, s: slotOf(e.t, tz) }));
    // Primero la franja exacta (mismo día de la semana y hora); si no basta,
    // el mismo tipo de día (laborable / sábado / domingo) a la misma hora.
    const exact = estimateCycle(withSlot.filter((x) => x.s.key === slot.key).map((x) => x.e), now, tz);
    if (exact && exact.confidence >= MIN_ESTIMATE_CONFIDENCE) return exact;
    const byType = estimateCycle(withSlot.filter((x) => x.s.dayTypeKey === slot.dayTypeKey).map((x) => x.e), now, tz);
    if (!exact) return byType;
    if (!byType) return exact;
    return byType.confidence > exact.confidence ? byType : exact;
  }

  async prediction(approachId: string, now: number): Promise<ProviderReading | null> {
    const m = await this.modelFor(approachId, now);
    return m ? predictAt(m, now, this.o.tz) : null;
  }
}
