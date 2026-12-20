import type { LngLat } from '../../lib/geo';
import { useLocationStore, type Fix } from '../../stores/locationStore';
import { useNavStore } from '../../stores/navStore';
import { useSettings } from '../../stores/settingsStore';
import { resetSignalAlerts, signalAlertsOnFix } from '../signals/signalAlerts';
import { getRoutingProvider, RoutingError, type Route } from '../routing';
import { crowdEndTrip, crowdOnFix } from '../crowd/crowdTrip';
import { clearSignals, loadSignalsForRoute, updateSignalProgress } from '../signals/service';
import { clearTrip, saveTrip } from './savedTrip';
import { NavTracker } from './tracker';
import { speak, stopSpeaking } from './voice';

/** Tiempo mínimo entre dos recálculos (no saturar al proveedor). */
export const REROUTE_COOLDOWN_MS = 10_000;

let tracker: NavTracker | null = null;
let unsub: (() => void) | null = null;
let rerouteAbort: AbortController | null = null;
let lastReroute = -Infinity;

const fixCoord = (f: Fix): LngLat => [f.lon, f.lat];

/**
 * Arranca la navegación giro a giro con la ruta de la vista previa. Escucha
 * el GPS fuera de React (subscribe) y publica el avance en navStore.
 * Debe llamarse dentro del toque en "Iniciar": iPhone solo deja hablar a la
 * web si la primera frase sale de un gesto del usuario.
 */
export function startNavigation(route: Route): void {
  stopNavigation();
  const nav = useNavStore.getState();
  nav.setRoute(route);
  nav.setStatus('navigating');
  nav.setRerouteError(null);
  // Fase 8: guardar el viaje para poder reanudarlo sin conexión.
  if (nav.destination) saveTrip(nav.destination, route);
  tracker = new NavTracker(route, useSettings.getState().units);
  resetSignalAlerts();
  lastReroute = -Infinity;
  void loadSignalsForRoute(route);
  speak(route.steps[0]?.instruction || 'Iniciando la ruta');

  unsub = useLocationStore.subscribe((s, prev) => {
    if (s.fix && s.fix !== prev.fix) onFix(s.fix);
  });
  const fix = useLocationStore.getState().fix;
  if (fix) onFix(fix);
}

export function stopNavigation(): void {
  unsub?.();
  unsub = null;
  rerouteAbort?.abort();
  rerouteAbort = null;
  tracker = null;
  stopSpeaking();
  crowdEndTrip();
  clearSignals();
  clearTrip();
  const nav = useNavStore.getState();
  if (nav.status !== 'idle') nav.setStatus('idle');
  nav.setProgress(null);
}

function onFix(fix: Fix): void {
  if (!tracker) return;
  const nav = useNavStore.getState();
  const snap = tracker.update({ coord: fixCoord(fix), accuracy: fix.accuracy, speed: fix.speed, t: fix.t });
  nav.setProgress({
    nextStep: snap.nextStep,
    distanceToManeuver: snap.distanceToManeuver,
    remaining: snap.remaining,
    remainingTime: snap.remainingTime,
    offRoute: snap.offRoute,
  });
  updateSignalProgress(snap.along, fixCoord(fix), (fix.speed ?? 0) >= 2 ? fix.course : null);
  // Fase 5: traza anónima (solo con el consentimiento activado). Tras llegar ya no:
  // si no, se empezaría otro trayecto con el coche aparcando.
  if (nav.status !== 'arrived') crowdOnFix(fix, snap.along);
  if (snap.announce) speak(snap.announce);
  // Fase 7: aviso de semáforo (opcional), solo si el giro a giro no habla ahora ni en unos segundos.
  else signalAlertsOnFix(fix.speed, snap.distanceToManeuver);
  if (snap.arrived && nav.status !== 'arrived') {
    nav.setStatus('arrived');
    clearTrip();
    crowdEndTrip();
    return;
  }
  if (snap.offRoute && nav.status === 'navigating' && Date.now() - lastReroute >= REROUTE_COOLDOWN_MS) {
    void reroute(fix);
  }
}

/** Recalcula desde la posición actual. Mientras tanto se sigue con la ruta vieja. */
async function reroute(fix: Fix): Promise<void> {
  const nav = useNavStore.getState();
  const dest = nav.destination?.coord;
  if (!dest) return;
  lastReroute = Date.now();
  nav.setStatus('rerouting');
  speak('Recalculando la ruta');
  rerouteAbort?.abort();
  const abort = new AbortController();
  rerouteAbort = abort;
  try {
    const route = await getRoutingProvider().route(
      { origin: fixCoord(fix), destination: dest, heading: fix.course },
      abort.signal,
    );
    if (abort.signal.aborted || !tracker) return;
    tracker = new NavTracker(route, useSettings.getState().units);
    void loadSignalsForRoute(route);
    const s = useNavStore.getState();
    s.setRoute(route);
    if (s.destination) saveTrip(s.destination, route);
    s.setRerouteError(null);
    s.setStatus('navigating');
    const now = useLocationStore.getState().fix;
    if (now) onFix(now);
  } catch (e) {
    if (abort.signal.aborted) return;
    const s = useNavStore.getState();
    s.setRerouteError(e instanceof RoutingError ? e.userMessage : 'No se ha podido recalcular la ruta.');
    // Se vuelve a intentar tras el tiempo de espera si sigue fuera de ruta.
    s.setStatus('navigating');
  }
}
