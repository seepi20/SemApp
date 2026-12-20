import type { Bbox, CoverageCrossing } from '@semapp/shared';

export interface CoverageMapProps {
  /** [lon, lat] inicial. */
  center: [number, number];
  crossings: readonly CoverageCrossing[];
  /** Se llama al terminar de mover el mapa con la caja visible. */
  onBbox: (bbox: Bbox) => void;
}
