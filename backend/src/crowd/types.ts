import type { SignalSource, TracePoint } from '@semapp/shared';

/**
 * Lo que se deduce de una traza al pasar por una aproximación (hora del servidor):
 * - green_onset: un coche parado arranca → empieza el verde (corregido por cola).
 * - red_seen: un coche se para antes de la línea → en ese momento estaba en rojo.
 * - green_seen: un coche pasa sin parar → en ese momento estaba en verde/ámbar.
 */
export type CrowdEventKind = 'green_onset' | 'red_seen' | 'green_seen';

export interface CrowdEvent {
  approachId: string;
  kind: CrowdEventKind;
  t: number;
}

/** Un cruce validado (la app lo informa; el servidor lo asocia a la aproximación). */
export interface StoredCrossing {
  approachId: string;
  signalId: string;
  source: SignalSource;
  /** true = acertó, false = falló. Los que no cuentan (ámbar/sin datos) no se guardan. */
  hit: boolean;
  t: number;
}

/** Aviso manual de un semáforo sin datos (apagado/intermitente o inexistente). */
export interface StoredIssue {
  signalId: string;
  kind: 'off' | 'missing';
  t: number;
}

export interface StoredTrace {
  receivedAt: number;
  points: TracePoint[];
}

/**
 * Almacén de la Fase 5. En memoria por defecto; PostGIS si hay DATABASE_URL.
 * Todo lo que guarda caduca a los RAW_RETENTION_DAYS (30) días: `purge`.
 */
export interface CrowdStore {
  readonly kind: 'memory' | 'postgis';
  saveTrace(trace: StoredTrace): Promise<void>;
  addEvents(events: readonly CrowdEvent[]): Promise<void>;
  addCrossings(crossings: readonly StoredCrossing[]): Promise<void>;
  eventsFor(approachId: string, since: number): Promise<CrowdEvent[]>;
  crossingsSince(since: number): Promise<StoredCrossing[]>;
  addIssues(issues: readonly StoredIssue[]): Promise<void>;
  issuesFor(signalId: string, since: number): Promise<StoredIssue[]>;
  /** Borra todo lo anterior a `before`. Devuelve cuántas filas borró de cada tipo. */
  purge(before: number): Promise<{ traces: number; events: number; crossings: number; issues: number }>;
  close(): Promise<void>;
}
