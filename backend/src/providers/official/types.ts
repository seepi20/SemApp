import type { SignalColor } from '@semapp/shared';

/**
 * Modelo interno de las fuentes oficiales (Fase 6). Los traductores (DGT 3.0,
 * ayuntamientos) convierten su formato a esto; el resto del backend no sabe
 * nada de J2735 ni de los campos de cada ciudad.
 */

/** Fase de un grupo semafórico (signal group) tal como la dio la fuente. */
export interface GroupPhase {
  /** 'unknown' si la fuente no dio un color claro (apagado, intermitente, valor no mapeado). */
  state: SignalColor;
  /** Fin de la fase, hora del servidor (epoch ms). null = la fuente no lo dio. */
  minEndTime: number | null;
  maxEndTime: number | null;
  likelyEndTime: number | null;
}

/** Un mensaje SPaT ya traducido: las fases de los grupos de un cruce. */
export interface IntersectionPhases {
  /** Clave del cruce en la fuente ("región:id" en J2735). */
  key: string;
  /** Hora a la que la fuente generó el dato (epoch ms), si la trae. */
  timestamp: number | null;
  groups: Map<number, GroupPhase>;
}

/** Una aproximación (brazo de entrada) de un cruce oficial. */
export interface TopologyApproach {
  /** Rumbo de llegada (hacia el cruce), 0-360, como en el catálogo. */
  heading: number;
  /** Grupos semafóricos que regulan los carriles de entrada de este brazo. */
  signalGroups: number[];
  /** Grupo del movimiento recto, si la topología lo indica. */
  straightGroup?: number;
}

/** Topología (MAP) de un cruce. */
export interface IntersectionTopology {
  key: string;
  lat: number;
  lon: number;
  approaches: TopologyApproach[];
}

/** Estado de una fuente oficial para /health. */
export interface OfficialStatus {
  name: string;
  kind: 'dgt30' | 'municipal';
  /** true = está en el agregador (configurada y arrancada). */
  active: boolean;
  /** Conexión viva con la fuente en tiempo real. */
  connected: boolean;
  /** Por qué está desactivada o el último error. */
  reason: string | null;
  lastMessageAt: number | null;
  intersections: number;
  badMessages: number;
}
