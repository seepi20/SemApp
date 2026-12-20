/**
 * Tinta y hueso. Se usa en un coche, de día con sol y de noche: fondo casi negro
 * y neutro (sin tinte azul), texto hueso, y el único color con croma es el de
 * los semáforos y los avisos. La acción principal es hueso sobre tinta, como
 * una señal de tráfico: no compite con el rojo/ámbar/verde del panel.
 */
export const colors = {
  panel: '#0e0f11',
  surface: '#17191c',
  panelBorder: '#2a2d32',
  text: '#f3f1ea',
  textDim: '#8e9298',
  /** Acción principal: relleno hueso. El texto encima es `onAccent`. */
  accent: '#f3f1ea',
  onAccent: '#0e0f11',
  warn: '#f2b233',
  danger: '#ef5b57',
  ok: '#4cc38a',
  button: '#1d2024',
} as const;

/** Tamaño mínimo de toque para usar con el móvil en el soporte. */
export const TOUCH = 56;

export const radius = { s: 8, m: 12, l: 18 } as const;

/** Etiquetas pequeñas en mayúsculas (unidad, estado). Se usan poco. */
export const label = {
  fontSize: 12,
  fontWeight: '700',
  letterSpacing: 1.4,
  textTransform: 'uppercase',
} as const;
