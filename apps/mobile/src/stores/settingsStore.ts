import { create } from 'zustand';
import type { ThemeSetting } from '../features/map/sun';
import { storage } from '../lib/storage';
import type { Units } from '../lib/units';

const KEY = 'semapp.settings.v1';

export type MapView = '2d' | '3d';
/** 2D: rumbo arriba (el mapa gira) o norte arriba (fijo). */
export type Orientation = 'heading' | 'north';

export interface Settings {
  units: Units;
  /** Avisos de voz de semáforos (Fase 7). Opcionales: apagados por defecto. */
  signalVoice: boolean;
  /** Vista con la que arranca el mapa. */
  defaultView: MapView;
  orientation: Orientation;
  /** Velocidad recomendada para llegar en verde (solo con datos oficiales). */
  glosa: boolean;
  /** Modo noche: automático por el sol, o fijo. */
  theme: ThemeSetting;
}

export const DEFAULT_SETTINGS: Settings = {
  units: 'metric',
  signalVoice: false,
  defaultView: '2d',
  orientation: 'heading',
  glosa: true,
  theme: 'auto',
};

const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T =>
  allowed.includes(v as T) ? (v as T) : d;

/** Lee los ajustes guardados; cualquier valor raro vuelve al de fábrica. */
export function parseSettings(raw: string | null): Settings {
  try {
    const v = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    return {
      units: pick(v.units, ['metric', 'imperial'] as const, DEFAULT_SETTINGS.units),
      signalVoice: typeof v.signalVoice === 'boolean' ? v.signalVoice : DEFAULT_SETTINGS.signalVoice,
      defaultView: pick(v.defaultView, ['2d', '3d'] as const, DEFAULT_SETTINGS.defaultView),
      orientation: pick(v.orientation, ['heading', 'north'] as const, DEFAULT_SETTINGS.orientation),
      glosa: typeof v.glosa === 'boolean' ? v.glosa : DEFAULT_SETTINGS.glosa,
      theme: pick(v.theme, ['auto', 'day', 'night'] as const, DEFAULT_SETTINGS.theme),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

interface SettingsState extends Settings {
  /** Vista actual (el botón 2D/3D); empieza en la de por defecto. */
  view: MapView;
  set: (patch: Partial<Settings>) => void;
  toggleView: () => void;
}

export const useSettings = create<SettingsState>((set, get) => ({
  ...DEFAULT_SETTINGS,
  view: DEFAULT_SETTINGS.defaultView,
  set: (patch) => {
    const next = { ...pickSettings(get()), ...patch };
    storage.set(KEY, JSON.stringify(next));
    // Cambiar la vista por defecto también cambia la actual.
    set(patch.defaultView ? { ...patch, view: patch.defaultView } : patch);
  },
  toggleView: () => set({ view: get().view === '3d' ? '2d' : '3d' }),
}));

// Fase 8: el estado *inicial* del store es el de fábrica (igual que el HTML
// pre-renderizado) y lo guardado se aplica justo después. Zustand hidrata
// con el estado inicial y re-renderiza después; antes, con "3D" o millas
// guardados, React veía otro texto, daba el error #418 y volvía a pintar la
// página entera al arrancar. Fuera de React (getState) ya vale lo guardado.
const stored = parseSettings(storage.get(KEY));
useSettings.setState({ ...stored, view: stored.defaultView });

function pickSettings(s: Settings): Settings {
  const { units, signalVoice, defaultView, orientation, glosa, theme } = s;
  return { units, signalVoice, defaultView, orientation, glosa, theme };
}
