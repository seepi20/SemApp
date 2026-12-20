/**
 * Estilo claro y amable, tipo Waze: tarjetas blancas redondeadas con sombra suave
 * sobre el mapa, azul vivo para la acción principal y texto azul marino. Los
 * semáforos (rojo/ámbar/verde) siguen siendo lo único con esos colores.
 */
export const colors = {
  panel: '#eef2f6',
  surface: '#ffffff',
  panelBorder: '#dbe2ea',
  text: '#16222f',
  textDim: '#5b6a7a',
  /** Acción principal: azul. El texto encima es `onAccent`. */
  accent: '#1a6fe0',
  onAccent: '#ffffff',
  warn: '#f2a516',
  danger: '#e5383b',
  ok: '#14934f',
  button: '#e6ecf3',
} as const;

/** Tamaño mínimo de toque para usar con el móvil en el soporte. */
export const TOUCH = 56;

export const radius = { s: 10, m: 16, l: 24, pill: 999 } as const;

/** Sombra suave de las tarjetas flotantes (con desplazamiento y desenfoque). */
export const shadow = {
  shadowColor: '#0b1b2b',
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.14,
  shadowRadius: 14,
  elevation: 6,
} as const;

/** Etiquetas pequeñas (unidad, estado). */
export const label = {
  fontSize: 12,
  fontWeight: '700',
  letterSpacing: 1,
  textTransform: 'uppercase',
} as const;
