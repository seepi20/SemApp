import { create } from 'zustand';
import type { Place } from '../features/geocoding/photon';
import type { Route } from '../features/routing/types';
import { storage } from '../lib/storage';

const MUTE_KEY = 'semapp.voiceMuted';

export type NavStatus = 'idle' | 'navigating' | 'rerouting' | 'arrived';

export interface NavProgress {
  nextStep: number;
  distanceToManeuver: number;
  remaining: number;
  remainingTime: number;
  offRoute: boolean;
}

interface NavState {
  /** Destino elegido en la búsqueda. */
  destination: Place | null;
  /** Ruta vigente (la de la vista previa o la de la navegación). */
  route: Route | null;
  status: NavStatus;
  progress: NavProgress | null;
  /** Último error de recálculo (la navegación sigue con la ruta anterior). */
  rerouteError: string | null;
  muted: boolean;
  setDestination: (p: Place | null) => void;
  setRoute: (r: Route | null) => void;
  setStatus: (s: NavStatus) => void;
  setProgress: (p: NavProgress | null) => void;
  setRerouteError: (e: string | null) => void;
  toggleMuted: () => void;
  reset: () => void;
}

export const useNavStore = create<NavState>((set, get) => ({
  destination: null,
  route: null,
  status: 'idle',
  progress: null,
  rerouteError: null,
  // Lo guardado se aplica tras crear el store (ver settingsStore, Fase 8).
  muted: false,
  setDestination: (destination) => set({ destination }),
  setRoute: (route) => set({ route }),
  setStatus: (status) => set({ status }),
  setProgress: (progress) => set({ progress }),
  setRerouteError: (rerouteError) => set({ rerouteError }),
  toggleMuted: () => {
    const muted = !get().muted;
    storage.set(MUTE_KEY, muted ? '1' : '0');
    set({ muted });
  },
  reset: () => set({ destination: null, route: null, status: 'idle', progress: null, rerouteError: null }),
}));
useNavStore.setState({ muted: storage.get(MUTE_KEY) === '1' });

export const selectIsNavigating = (s: NavState): boolean =>
  s.status === 'navigating' || s.status === 'rerouting';
