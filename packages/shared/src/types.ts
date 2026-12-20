/**
 * Tipos compartidos entre la app (apps/mobile) y el backend (backend/).
 * Todas las horas son milisegundos epoch del RELOJ DEL SERVIDOR.
 */

export type SignalColor = 'green' | 'amber' | 'red' | 'unknown';

/**
 * De dónde sale el dato:
 * - official: centro de control (DGT 3.0, ayuntamiento). Fases 5-6.
 * - estimate: estimación (colaborativa u otra). Fases 5-6.
 * - mock: simulador de desarrollo/demo. Nunca en producción.
 */
export type SignalSource = 'official' | 'estimate' | 'mock';

/** Estado de UN semáforo visto desde UNA aproximación (sentido de llegada). */
export interface SignalApproachState {
  /** Id del semáforo (id del primer nodo OSM del grupo, como en la app). */
  id: string;
  /** Id de la aproximación en el servidor: `${id}@${rumbo}`. */
  approachId: string;
  lat: number;
  lon: number;
  /** Rumbo de llegada, grados 0-360 (0 = norte, 90 = este). */
  approachHeading: number;
  state: SignalColor;
  /** Cuándo puede acabar, como pronto / como tarde / lo más probable. null si unknown. */
  minEndTime: number | null;
  maxEndTime: number | null;
  likelyEndTime: number | null;
  /** 0-1. */
  confidence: number;
  source: SignalSource;
  /** Última vez que la fuente confirmó el dato (hora del servidor). */
  lastUpdate: number;
}

/** Semáforo de la ventana que el cliente tiene por delante. */
export interface SubscribeSignal {
  id: string;
  lat: number;
  lon: number;
  approachHeading: number;
}

// ---- Mensajes cliente → servidor ----

export interface HelloMsg {
  type: 'hello';
  protocol: number;
  app?: string;
}

/** Sincronización de reloj (estilo NTP). t0 = hora local del móvil al enviar. */
export interface PingMsg {
  type: 'ping';
  id: number;
  t0: number;
}

export interface SubscribeMsg {
  type: 'subscribe';
  /** Posición actual del coche: el servidor rechaza semáforos a más de MAX_WINDOW_M. */
  position: { lat: number; lon: number };
  signals: SubscribeSignal[];
}

export interface UnsubscribeMsg {
  type: 'unsubscribe';
}

export type ClientMsg = HelloMsg | PingMsg | SubscribeMsg | UnsubscribeMsg;

// ---- Mensajes servidor → cliente ----

export interface WelcomeMsg {
  type: 'welcome';
  protocol: number;
  serverTime: number;
  mode: 'development' | 'demo' | 'production';
  providers: string[];
}

/** t1 = hora del servidor al recibir el ping, t2 = al responder. */
export interface PongMsg {
  type: 'pong';
  id: number;
  t0: number;
  t1: number;
  t2: number;
}

export interface SignalsMsg {
  type: 'signals';
  serverTime: number;
  signals: SignalApproachState[];
  /** Ids pedidos que el servidor descartó (fuera de la ventana o de más). */
  rejected?: string[];
}

export interface ErrorMsg {
  type: 'error';
  code: 'bad_message' | 'protocol' | 'too_many' | 'internal';
  message: string;
}

export type ServerMsg = WelcomeMsg | PongMsg | SignalsMsg | ErrorMsg;
