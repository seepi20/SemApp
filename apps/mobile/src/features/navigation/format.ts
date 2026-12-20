import type { ManeuverType } from '../routing/types';

/** "350 m", "1,2 km" (o pies/millas según Ajustes): ver lib/units. */
export { formatDistance } from '../../lib/units';

/** "8 min", "1 h 05 min". */
export function formatDuration(s: number): string {
  const min = Math.max(1, Math.round(s / 60));
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

/** Hora de llegada "10:42". */
export function formatEta(secondsFromNow: number, now: Date = new Date()): string {
  const d = new Date(now.getTime() + secondsFromNow * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Flecha de la maniobra (texto: se ve igual en web y nativo). */
export function maneuverSymbol(type: ManeuverType): string {
  switch (type) {
    case 'left':
    case 'sharp-left':
      return '↰';
    case 'right':
    case 'sharp-right':
      return '↱';
    case 'slight-left':
    case 'keep-left':
      return '↖';
    case 'slight-right':
    case 'keep-right':
      return '↗';
    case 'u-turn':
      return '↶';
    case 'roundabout':
    case 'exit-roundabout':
      return '⟳';
    case 'arrive':
      return '◉';
    default:
      return '↑';
  }
}
