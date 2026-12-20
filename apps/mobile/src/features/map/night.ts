import { create } from 'zustand';
import { env } from '../../config/env';
import { useLocationStore } from '../../stores/locationStore';
import { useSettings } from '../../stores/settingsStore';
import { resolveNight } from './sun';

/**
 * Modo noche (Fase 7). Un único booleano que cambia como mucho una vez por
 * minuto: el mapa solo cambia de estilo cuando de verdad pasa de día a noche.
 */
export const useNight = create<{ night: boolean }>(() => ({ night: false }));

const CHECK_MS = 60_000;

export function evaluateNight(now = Date.now()): void {
  const fix = useLocationStore.getState().fix;
  const pos = fix ? { lat: fix.lat, lon: fix.lon } : { lat: env.initialCenter[1], lon: env.initialCenter[0] };
  const night = resolveNight(useSettings.getState().theme, now, pos);
  if (night !== useNight.getState().night) useNight.setState({ night });
}

/** Arranca la comprobación periódica. Devuelve cómo pararla. */
export function startNightWatcher(): () => void {
  evaluateNight();
  const timer = setInterval(() => evaluateNight(), CHECK_MS);
  // El ajuste cambia al momento; el primer fix también (puede cambiar de zona).
  const unsubSettings = useSettings.subscribe((s, p) => {
    if (s.theme !== p.theme) evaluateNight();
  });
  let hadFix = !!useLocationStore.getState().fix;
  const unsubLoc = useLocationStore.subscribe((s) => {
    if (!hadFix && s.fix) {
      hadFix = true;
      evaluateNight();
    }
  });
  return () => {
    clearInterval(timer);
    unsubSettings();
    unsubLoc();
  };
}
