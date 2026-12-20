import { useNight } from '../features/map/night';

/**
 * Dos paletas. De día, superficies claras y planas con azul de señal de
 * carretera. De noche, claro sobre oscuro (lo piden las guías de Android for
 * Cars y TomTom: la polaridad positiva deslumbra y deja imágenes residuales) y
 * un acento cian. El rojo/ámbar/verde queda para los semáforos y los avisos.
 */
const day = {
  panel: '#f1f3f4',
  surface: '#ffffff',
  panelBorder: '#d3d9de',
  text: '#1c2126',
  textDim: '#58636e',
  accent: '#0b5cd5',
  onAccent: '#ffffff',
  warn: '#f2a516',
  danger: '#d93a2f',
  ok: '#13804a',
  button: '#e7eaed',
  pressed: '#d9dee3',
  banner: '#16324f',
} as const;

const night: Palette = {
  panel: '#0f1317',
  surface: '#1a2027',
  panelBorder: '#2c353f',
  text: '#eef2f5',
  textDim: '#9aa6b2',
  accent: '#38b6ff',
  onAccent: '#04141f',
  warn: '#f5b83a',
  danger: '#ff6b62',
  ok: '#3ccf86',
  button: '#232b34',
  pressed: '#2d3742',
  banner: '#0a2136',
};

export type Palette = { [K in keyof typeof day]: string };
export const palettes: { day: Palette; night: Palette } = { day, night };

/** Paleta actual (día o noche automático/fijo). Cambia como mucho una vez por minuto. */
export function useColors(): Palette {
  return useNight((s) => (s.night ? night : day));
}

/** Tamaño mínimo de toque para usar con el móvil en el soporte. */
export const TOUCH = 56;

export const radius = { s: 6, m: 10, l: 16, pill: 999 } as const;

/** Sombra corta y suave, solo en lo que flota sobre el mapa. */
export const shadow = {
  shadowColor: '#000000',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.18,
  shadowRadius: 6,
  elevation: 4,
} as const;

/** Overpass: tipografía inspirada en la rotulación de carreteras (licencia libre). */
export const font = {
  regular: 'Overpass_400Regular',
  semibold: 'Overpass_600SemiBold',
  bold: 'Overpass_700Bold',
  extrabold: 'Overpass_800ExtraBold',
} as const;

/** Etiquetas pequeñas (unidad, estado). */
export const label = {
  fontFamily: font.bold,
  fontSize: 12,
  letterSpacing: 1,
  textTransform: 'uppercase',
} as const;
