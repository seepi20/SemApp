/** Lógica de cámara compartida por el mapa web y el nativo. */

/** Zoom según la velocidad: más lejos cuanto más rápido. */
export function zoomForSpeed(kmh: number | null): number {
  const v = kmh ?? 0;
  return Math.min(17.5, Math.max(14.5, 17.5 - v / 40));
}

/** Por debajo de esto el rumbo del GPS no es fiable y no se gira el mapa. */
export const COURSE_MIN_SPEED = 2; // m/s

import type { LngLat } from '../../lib/geo';

export interface DriveMapProps {
  /** Ruta a dibujar (null = ninguna). */
  route?: readonly LngLat[] | null;
  /** Punto de destino a marcar. */
  destination?: LngLat | null;
  /** Semáforos a marcar (se agrupan al alejar el mapa). */
  signals?: readonly LngLat[] | null;
  /** Encuadrar la ruta entera (vista previa). Desactiva el seguimiento. */
  fitRoute?: boolean;
  /** La cámara sigue al vehículo (rumbo arriba). */
  follow: boolean;
  /** El usuario ha movido el mapa a mano: se deja de seguir. */
  onUserPan: () => void;
}
