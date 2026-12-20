import type { LngLat } from '../../lib/geo';

/** Tipo de maniobra, independiente del proveedor (ORS, GraphHopper…). */
export type ManeuverType =
  | 'depart'
  | 'arrive'
  | 'straight'
  | 'slight-left'
  | 'left'
  | 'sharp-left'
  | 'slight-right'
  | 'right'
  | 'sharp-right'
  | 'u-turn'
  | 'roundabout'
  | 'exit-roundabout'
  | 'keep-left'
  | 'keep-right';

export interface RouteStep {
  type: ManeuverType;
  /** Texto de la maniobra en español, tal como lo da el proveedor. */
  instruction: string;
  /** Calle a la que se entra ("" si no tiene nombre). */
  name: string;
  /** Metros de este paso (desde su maniobra hasta la siguiente). */
  distance: number;
  /** Segundos estimados de este paso. */
  duration: number;
  /** Índice en `geometry` donde ocurre la maniobra de este paso. */
  startIndex: number;
  /** Salida de la rotonda, si aplica. */
  exit?: number;
}

export interface Route {
  geometry: LngLat[];
  /** Metros totales. */
  distance: number;
  /** Segundos totales. */
  duration: number;
  steps: RouteStep[];
  /** Quién la ha calculado (para el aviso de "ruta de demostración"). */
  provider: string;
}

export interface RouteRequest {
  origin: LngLat;
  destination: LngLat;
  /** Rumbo actual (para no proponer media vuelta al recalcular). Opcional. */
  heading?: number | null;
}

/** Contrato de cualquier proveedor de rutas. */
export interface RoutingProvider {
  readonly id: string;
  /** true si las rutas son inventadas (sin servicio real). */
  readonly demo: boolean;
  route(req: RouteRequest, signal?: AbortSignal): Promise<Route>;
}

export class RoutingError extends Error {
  constructor(
    message: string,
    /** Texto para la persona usuaria, ya en español. */
    readonly userMessage: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'RoutingError';
  }
}
