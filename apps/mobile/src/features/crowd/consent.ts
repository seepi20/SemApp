import { create } from 'zustand';
import { storage } from '../../lib/storage';

const KEY = 'semapp.crowd.optin.v1';

interface ConsentState {
  /** "Compartir datos anónimos". Desactivado por defecto: solo con un sí explícito. */
  enabled: boolean;
  /** Cuándo se dio el consentimiento (para enseñarlo en Ajustes). */
  since: number | null;
  setEnabled: (on: boolean) => void;
}

function load(): { enabled: boolean; since: number | null } {
  try {
    const raw = storage.get(KEY);
    if (!raw) return { enabled: false, since: null };
    const v = JSON.parse(raw) as { enabled?: unknown; since?: unknown };
    return v.enabled === true ? { enabled: true, since: typeof v.since === 'number' ? v.since : null } : { enabled: false, since: null };
  } catch {
    return { enabled: false, since: null };
  }
}

/** Listeners que deben borrar lo pendiente al retirar el consentimiento. */
const onRevoke = new Set<() => void>();
export function addRevokeListener(fn: () => void): () => void {
  onRevoke.add(fn);
  return () => onRevoke.delete(fn);
}

export const useCrowdConsent = create<ConsentState>((set) => ({
  // Lo guardado se aplica tras crear el store (ver settingsStore, Fase 8).
  enabled: false,
  since: null,
  setEnabled: (on) => {
    if (on) {
      const since = Date.now();
      storage.set(KEY, JSON.stringify({ enabled: true, since }));
      set({ enabled: true, since });
    } else {
      // Retirar el consentimiento borra también lo que esperaba para subirse.
      storage.remove(KEY);
      set({ enabled: false, since: null });
      for (const fn of onRevoke) fn();
    }
  },
}));
useCrowdConsent.setState(load());
