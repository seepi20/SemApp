import { signalDisplay } from '@semapp/shared';
import { env } from '../../config/env';
import { useLocationStore, type Fix } from '../../stores/locationStore';
import { useSignalStore } from '../signals/service';
import { serverNow, useLiveSignals } from '../sync/liveSignals';
import { addRevokeListener, useCrowdConsent } from './consent';
import { CrossingWatcher, type Prediction, type WatchedSignal } from './crossingWatcher';
import { MAX_TRIP_POINTS, TripCollector } from './tripCollector';
import { CrowdUploader } from './uploader';

/**
 * Fase 5, lado de la app. Solo hace algo si el usuario activó "Compartir datos
 * anónimos" Y hay servidor configurado Y la posición es real (nunca con el
 * simulador `?sim=1`: no se mezclan trayectos falsos con los de verdad).
 */
export function crowdActive(): boolean {
  return useCrowdConsent.getState().enabled && !!env.crowdApiUrl && !useLocationStore.getState().simulated;
}

const collector = new TripCollector();
const watcher = new CrossingWatcher();
export const crowdUploader = new CrowdUploader(() => env.crowdApiUrl, {
  allowed: () => useCrowdConsent.getState().enabled,
});

addRevokeListener(() => {
  collector.discard();
  watcher.reset();
  crowdUploader.clear();
});

/** Lo que muestra el panel ahora para un semáforo (igual que SignalLight). */
function predictionFor(id: string): Prediction {
  const live = useLiveSignals.getState();
  const s = live.states[id];
  if (!s || !live.clockSynced || live.connection !== 'open') return { state: 'unknown', source: 'none' };
  const d = signalDisplay(s, serverNow());
  return d.kind === 'known' ? { state: d.color, source: d.source } : { state: 'unknown', source: 'none' };
}

let lastSignalsRef: unknown = null;
let watched: WatchedSignal[] = [];

/** Llamar con cada lectura del GPS mientras se navega. */
export function crowdOnFix(fix: Fix, along: number): void {
  if (!crowdActive()) {
    if (collector.size) collector.discard();
    return;
  }
  collector.add({ t: fix.t, lat: fix.lat, lon: fix.lon, speed: fix.speed, heading: fix.course, accuracy: fix.accuracy });

  const routeSignals = useSignalStore.getState().signals;
  if (routeSignals !== lastSignalsRef) {
    lastSignalsRef = routeSignals;
    watched = routeSignals.map((s) => ({ id: String(s.id), along: s.along, lat: s.coord[1], lon: s.coord[0] }));
    collector.addSignals(watched.map(({ id, lat, lon }) => ({ id, lat, lon })));
  }
  for (const c of watcher.update(watched, along, fix.speed, fix.course, fix.t, predictionFor)) collector.addCrossing(c);

  // Trayecto larguísimo: se cierra esta parte y se empieza otra (con su recorte).
  if (collector.size >= MAX_TRIP_POINTS) crowdUploader.enqueue(collector.finish());
}

/** Fin del trayecto (llegada o "Terminar"): recorta y sube en segundo plano. */
export function crowdEndTrip(): void {
  watcher.reset();
  lastSignalsRef = null;
  watched = [];
  if (!crowdActive()) {
    collector.discard();
    return;
  }
  crowdUploader.enqueue(collector.finish());
}
