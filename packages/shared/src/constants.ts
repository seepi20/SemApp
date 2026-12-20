export const PROTOCOL_VERSION = 1;

/** Ventana de semáforos que el cliente pide por delante, a lo largo de la ruta. */
export const WINDOW_AHEAD_M = 2500;
/** Lo más lejos (en línea recta) que el servidor acepta un semáforo de la posición. */
export const MAX_WINDOW_M = 3000;
/** Semáforos por suscripción, como mucho. */
export const MAX_SIGNALS_PER_SUBSCRIPTION = 40;

/** Un dato oficial sin confirmar durante más de esto pasa a 'unknown'. */
export const OFFICIAL_MAX_AGE_MS = 3000;
/** Una estimación con menos confianza que esto pasa a 'unknown'. */
export const MIN_ESTIMATE_CONFIDENCE = 0.6;

/** Dos rumbos a menos de esto son la misma aproximación. */
export const APPROACH_TOLERANCE_DEG = 45;

/** Cada cuánto re-sincroniza el reloj el cliente. */
export const CLOCK_RESYNC_MS = 30_000;
