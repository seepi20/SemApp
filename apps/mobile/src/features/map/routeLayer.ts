import type { LngLat } from '../../lib/geo';
import { palettes } from '../../ui/theme';

const colors = { ...palettes.day, accent: '#2f86ff' };

/** GeoJSON con la línea de la ruta y el punto de destino (una sola fuente). */
export function routeGeoJson(
  route: readonly LngLat[] | null | undefined,
  dest: LngLat | null | undefined,
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  if (route && route.length >= 2) {
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: route.map((p) => [p[0], p[1]]) },
    });
  }
  if (dest) {
    features.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [dest[0], dest[1]] } });
  }
  return { type: 'FeatureCollection', features };
}

export const ROUTE_SOURCE = 'semapp-route';

/** Estilos compartidos por la web y el nativo. */
export const routePaint = {
  casing: { 'line-color': '#0a3a8c', 'line-width': 11, 'line-opacity': 0.9 },
  line: { 'line-color': colors.accent, 'line-width': 7 },
  dest: {
    'circle-radius': 9,
    'circle-color': colors.danger,
    'circle-stroke-color': '#ffffff',
    'circle-stroke-width': 3,
  },
} as const;

export const routeLayout = { 'line-join': 'round', 'line-cap': 'round' } as const;

export const SIGNAL_SOURCE = 'semapp-signals';

export function signalsGeoJson(points: readonly LngLat[] | null | undefined): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: (points ?? []).map((p) => ({
      type: 'Feature' as const,
      properties: {},
      geometry: { type: 'Point' as const, coordinates: [p[0], p[1]] },
    })),
  };
}

/** Agrupado: por debajo de zoom 16 los semáforos cercanos se juntan en un círculo con el número. */
export const signalCluster = { cluster: true, clusterRadius: 36, clusterMaxZoom: 15 } as const;

export const signalPaint = {
  cluster: {
    'circle-color': '#20262e',
    'circle-radius': ['step', ['get', 'point_count'], 13, 5, 16, 15, 20],
    'circle-stroke-color': colors.warn,
    'circle-stroke-width': 2,
  },
  clusterCount: { 'text-color': '#ffffff' },
  single: {
    'circle-color': '#20262e',
    'circle-radius': 7,
    'circle-stroke-color': colors.warn,
    'circle-stroke-width': 2.5,
  },
} as const;

export const signalCountLayout = {
  'text-field': ['get', 'point_count_abbreviated'],
  'text-font': ['Noto Sans Bold'],
  'text-size': 13,
  'text-allow-overlap': true,
} as const;
