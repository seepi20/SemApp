import { signalDisplay, type SignalDisplay } from '@semapp/shared';
import { useNavStore } from '../../stores/navStore';
import { useSettings } from '../../stores/settingsStore';
import { speakSignal, voiceFree } from '../navigation/voice';
import { serverNow, useLiveSignals } from '../sync/liveSignals';
import { useSignalStore } from './service';
import { navQuietFor, SignalVoiceAlerts } from './signalVoice';

/** Avisos de voz de semáforos durante la navegación (se llama con cada fix). */
const alerts = new SignalVoiceAlerts();

export function resetSignalAlerts(): void {
  alerts.reset();
}

export function signalAlertsOnFix(speed: number | null, distanceToManeuver: number | null): void {
  const settings = useSettings.getState();
  if (!settings.signalVoice || useNavStore.getState().muted) return;
  const live = useLiveSignals.getState();
  const usable = live.connection === 'open' && live.clockSynced;
  const now = serverNow();
  // Mismo criterio que el panel: sin conexión o sin reloj, todo 'unknown'.
  const display = (id: string): SignalDisplay => {
    const s = live.states[id];
    return usable && s ? signalDisplay(s, now) : { kind: 'unknown' };
  };
  const upcoming = useSignalStore.getState().upcoming.map((u) => ({ id: String(u.id), distance: u.distance }));
  const canSpeak = voiceFree() && navQuietFor(distanceToManeuver, speed);
  const r = alerts.step({ upcoming, speed, display, canSpeak, units: settings.units });
  if (r) speakSignal(r.text);
}
