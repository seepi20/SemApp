import { create } from 'zustand';

export interface Fix {
  lat: number;
  lon: number;
  /** Precisión horizontal en metros. */
  accuracy: number | null;
  /** Velocidad Doppler en m/s (sin filtrar). */
  speed: number | null;
  /** Rumbo de marcha en grados (0 = norte), solo fiable en movimiento. */
  course: number | null;
  t: number;
}

export type PermissionState = 'unknown' | 'granted' | 'denied' | 'unavailable';

interface LocationState {
  fix: Fix | null;
  permission: PermissionState;
  motion: 'off' | 'on' | 'denied' | 'unavailable';
  error: string | null;
  /** Posición simulada (pruebas): el GPS real se ignora mientras está activa. */
  simulated: boolean;
  setFix: (fix: Fix) => void;
  setSimulated: (on: boolean) => void;
  setPermission: (p: PermissionState) => void;
  setMotion: (m: LocationState['motion']) => void;
  setError: (e: string | null) => void;
}

export const useLocationStore = create<LocationState>((set) => ({
  fix: null,
  permission: 'unknown',
  motion: 'off',
  error: null,
  simulated: false,
  setFix: (fix) => set({ fix }),
  setSimulated: (simulated) => set({ simulated }),
  setPermission: (permission) => set({ permission }),
  setMotion: (motion) => set({ motion }),
  setError: (error) => set({ error }),
}));
