import Svg, { Path } from 'react-native-svg';

export type IconName =
  | 'search'
  | 'settings'
  | 'cube'
  | 'locate'
  | 'close'
  | 'check'
  | 'arrow-straight'
  | 'turn-left'
  | 'turn-right'
  | 'slight-left'
  | 'slight-right'
  | 'u-turn'
  | 'roundabout'
  | 'flag'
  | 'refresh';

/** Todos los iconos: cuadrícula de 24, trazo de 2,2 con extremos redondeados. */
const PATHS: Record<IconName, string[]> = {
  search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z', 'm20 20-4-4'],
  settings: [
    'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z',
    'M19.4 13.5a7.6 7.6 0 0 0 0-3l1.8-1.4-1.8-3.1-2.2.8a7.5 7.5 0 0 0-2.6-1.5L14.2 3h-3.6l-.4 2.3A7.5 7.5 0 0 0 7.6 6.8l-2.2-.8-1.8 3.1L5.4 10.5a7.6 7.6 0 0 0 0 3l-1.8 1.4 1.8 3.1 2.2-.8a7.5 7.5 0 0 0 2.6 1.5l.4 2.3h3.6l.4-2.3a7.5 7.5 0 0 0 2.6-1.5l2.2.8 1.8-3.1-1.8-1.4Z',
  ],
  cube: ['M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z', 'M4 7.5 12 12l8-4.5', 'M12 12v9'],
  locate: ['M12 5v3', 'M12 16v3', 'M5 12h3', 'M16 12h3', 'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z'],
  close: ['M6 6l12 12', 'M18 6 6 18'],
  check: ['m5 12.5 4.5 4.5L19 7.5'],
  'arrow-straight': ['M12 20V5', 'm6 11 6-6 6 6'],
  'turn-left': ['M18 20v-7a4 4 0 0 0-4-4H6', 'm10 4-4 5 4 5'],
  'turn-right': ['M6 20v-7a4 4 0 0 1 4-4h8', 'm14 4 4 5-4 5'],
  'slight-left': ['M16 20v-6L8 6', 'M8 12V6h6'],
  'slight-right': ['M8 20v-6l8-8', 'M16 12V6h-6'],
  'u-turn': ['M8 20V9a4 4 0 0 1 8 0v4', 'm12.5 10 3.5 4 3.5-4'],
  roundabout: ['M12 20v-4', 'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z', 'M15.5 12H20', 'm17.5 9.5 2.5 2.5-2.5 2.5'],
  flag: ['M6 21V4', 'M6 5h11l-2.5 4 2.5 4H6'],
  refresh: ['M20 11a8 8 0 1 0-2.3 5.7', 'M20 5v6h-6'],
};

export default function Icon({ name, size = 24, color = '#16222f', strokeWidth = 2.2 }: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessibilityElementsHidden importantForAccessibility="no">
      {PATHS[name].map((d, i) => (
        <Path key={i} d={d} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </Svg>
  );
}

/** Icono de una maniobra de giro a giro. */
export function maneuverIcon(type: string): IconName {
  switch (type) {
    case 'left':
    case 'sharp-left':
      return 'turn-left';
    case 'right':
    case 'sharp-right':
      return 'turn-right';
    case 'slight-left':
    case 'keep-left':
      return 'slight-left';
    case 'slight-right':
    case 'keep-right':
      return 'slight-right';
    case 'u-turn':
      return 'u-turn';
    case 'roundabout':
    case 'exit-roundabout':
      return 'roundabout';
    case 'arrive':
      return 'flag';
    default:
      return 'arrow-straight';
  }
}
