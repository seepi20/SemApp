import { create } from 'zustand';

interface AppState {
  /** Aviso de seguridad aceptado en esta sesión (se muestra en cada arranque). */
  disclaimerAccepted: boolean;
  acceptDisclaimer: () => void;
}

export const useAppStore = create<AppState>((set) => ({
  disclaimerAccepted: false,
  acceptDisclaimer: () => set({ disclaimerAccepted: true }),
}));
