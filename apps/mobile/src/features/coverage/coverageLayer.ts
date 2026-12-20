import type { CoverageCrossing, CoverageType } from '@semapp/shared';

export const COVERAGE_SOURCE = 'semapp-coverage';

/**
 * Colores del mapa de cobertura. A propósito NO son rojo/ámbar/verde: esto no
 * es el estado de ningún semáforo, solo de dónde salen los datos.
 */
export const COVERAGE_STYLE: Record<CoverageType, { color: string; label: string; radius: number }> = {
  official: { color: '#1565ff', label: 'Oficial', radius: 8 },
  estimate: { color: '#b26bff', label: 'Estimado', radius: 7 },
  none: { color: '#7d8894', label: 'Sin datos', radius: 5 },
};

export function coverageGeoJson(list: readonly CoverageCrossing[]) {
  return {
    type: 'FeatureCollection' as const,
    features: list.map((c) => ({
      type: 'Feature' as const,
      properties: { id: c.id, type: c.type },
      geometry: { type: 'Point' as const, coordinates: [c.lon, c.lat] },
    })),
  };
}

const byType = <T>(pick: (s: (typeof COVERAGE_STYLE)[CoverageType]) => T) => [
  'match',
  ['get', 'type'],
  'official',
  pick(COVERAGE_STYLE.official),
  'estimate',
  pick(COVERAGE_STYLE.estimate),
  pick(COVERAGE_STYLE.none),
];

export const coveragePaint = {
  'circle-color': byType((s) => s.color),
  'circle-radius': byType((s) => s.radius),
  'circle-stroke-color': '#ffffff',
  'circle-stroke-width': 2,
} as const;

/** Los oficiales se pintan encima de los estimados y estos encima de los grises. */
export const coverageLayout = {
  'circle-sort-key': ['match', ['get', 'type'], 'official', 2, 'estimate', 1, 0],
} as const;
