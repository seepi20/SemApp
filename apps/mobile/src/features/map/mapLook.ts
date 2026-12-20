import { env } from '../../config/env';
import type { MapView, Orientation } from '../../stores/settingsStore';

/**
 * Aspecto del mapa (Fase 7), común al mapa web y al nativo: estilo día/noche,
 * inclinación 2D/3D, orientación y edificios extruidos.
 */

export const PITCH_3D = 60;
/** Los edificios en 3D solo aparecen desde este zoom (antes serían ruido). */
export const BUILDINGS_MIN_ZOOM = 15;
export const BUILDINGS_LAYER = 'semapp-buildings-3d';
/** Fuente vectorial de los estilos de OpenFreeMap (esquema OpenMapTiles). */
export const VECTOR_SOURCE = 'openmaptiles';

export const styleUrl = (night: boolean): string => (night ? env.mapStyleNight : env.mapStyleDay);

export const pitchFor = (view: MapView, fitRoute = false): number => (view === '3d' && !fitRoute ? PITCH_3D : 0);

/**
 * Rumbo de la cámara: norte arriba solo en 2D con ese ajuste; en 3D siempre
 * mirando hacia donde se va (el 3D con el norte fijo marea).
 */
export function bearingFor(view: MapView, orientation: Orientation, course: number | null, current: number): number {
  if (view === '2d' && orientation === 'north') return 0;
  return course ?? current;
}

/**
 * Capas del estilo base que se ocultan para dejar el mapa minimalista:
 * comercios/POI, números de portal y otros rótulos que no ayudan a conducir.
 */
export const HIDDEN_SOURCE_LAYERS = ['poi', 'housenumber', 'aerodrome_label', 'mountain_peak'] as const;

export function buildingsPaint(night: boolean) {
  return {
    'fill-extrusion-color': night ? '#2b3644' : '#d6dbe1',
    // Crecen al pasar el umbral en vez de aparecer de golpe.
    'fill-extrusion-height': [
      'interpolate',
      ['linear'],
      ['zoom'],
      BUILDINGS_MIN_ZOOM,
      0,
      BUILDINGS_MIN_ZOOM + 0.5,
      ['coalesce', ['get', 'render_height'], 8],
    ],
    'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
    'fill-extrusion-opacity': night ? 0.85 : 0.75,
  } as const;
}
