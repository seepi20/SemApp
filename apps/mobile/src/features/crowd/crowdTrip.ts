import { signalDisplay, type SignalMarkKind } from '@semapp/shared';
import { env } from '../../config/env';
import { useLocationStore, type Fix } from '../../stores/locationStore';
import { useSignalStore } from '../signals/service';
import { serverNow, useLiveSignals } from '../sync/liveSignals';
import { addRevokeListener, useCrowdConsent } from './consent';
import { CrossingWatcher, type Prediction, type WatchedSignal } from './crossingWatcher';
import { closeHelpTrip, noteHelped, noteMarked, resetHelpSummary, useCrowdHelp, type HelpCard } from './helpStore';
import { StopDetector } from './stopDetector';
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
const stops = new StopDetector();
export const crowdUploader = new CrowdUploader(() => env.crowdApiUrl, {
  allowed: () => useCrowdConsent.getState().enabled,
});

addRevokeListener(() => {
  collector.discard();
  watcher.reset();
  crowdUploader.clear();
  useCrowdHelp.setState({ card: null, marked: {}, tripHelped: [] });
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
/** Último rumbo con el coche en marcha (parado, el GPS no lo da bien). */
let lastHeading: number | null = null;
let tripStarted = false;

/**
 * Qué tarjeta toca con el coche parado ante `signalId` (o ninguna):
 * - con datos en el panel, ninguna: no hace falta ayuda;
 * - compartiendo (o simulando con compartir activado): "recogiendo datos";
 * - sin compartir, con servidor y sin "Ahora no" reciente: la invitación.
 */
function cardFor(signalId: string | null, now: number): HelpCard | null {
  if (!signalId || predictionFor(signalId).state !== 'unknown') return null;
  const consent = useCrowdConsent.getState().enabled;
  const simulated = useLocationStore.getState().simulated;
  if (!env.crowdApiUrl && !simulated) return null;
  if (consent) return { signalId, mode: 'helping', demo: simulated };
  if (useCrowdHelp.getState().inviteSnoozedUntil > now) return null;
  return { signalId, mode: 'invite', demo: simulated };
}

/** Llamar con cada lectura del GPS mientras se navega. */
export function crowdOnFix(fix: Fix, along: number): void {
  if (!tripStarted) {
    tripStarted = true;
    resetHelpSummary();
  }
  const active = crowdActive();
  if (!active && collector.size) collector.discard();
  if (active) collector.add({ t: fix.t, lat: fix.lat, lon: fix.lon, speed: fix.speed, heading: fix.course, accuracy: fix.accuracy });
  if (fix.course !== null && (fix.speed ?? 0) >= 2) lastHeading = fix.course;

  const routeSignals = useSignalStore.getState().signals;
  if (routeSignals !== lastSignalsRef) {
    lastSignalsRef = routeSignals;
    watched = routeSignals.map((s) => ({ id: String(s.id), along: s.along, lat: s.coord[1], lon: s.coord[0] }));
    if (active) collector.addSignals(watched.map(({ id, lat, lon }) => ({ id, lat, lon })));
  }
  // Compartiendo (o simulando con compartir activado, para verlo sin enviar nada).
  const helping = active || (useCrowdConsent.getState().enabled && useLocationStore.getState().simulated);
  const reports = watcher.update(watched, along, fix.speed, fix.course, fix.t, predictionFor, (id) => {
    if (helping) noteHelped(id);
  });
  if (active) for (const c of reports) collector.addCrossing(c);

  useCrowdHelp.getState().setCard(cardFor(stops.update(watched, along, fix.speed, fix.t), fix.t));

  // Trayecto larguísimo: se cierra esta parte y se empieza otra (con su recorte).
  if (active && collector.size >= MAX_TRIP_POINTS) crowdUploader.enqueue(collector.finish());
}

/**
 * Aporte manual desde la tarjeta (solo existe con el coche parado ante un
 * semáforo sin datos). Devuelve false si no se pudo anotar.
 */
export function crowdMark(kind: SignalMarkKind, now = Date.now()): boolean {
  const help = useCrowdHelp.getState();
  const card = help.card;
  if (!card || card.mode !== 'helping') return false;
  if (kind === 'green' && !help.copilot) return false;
  const done = help.marked[card.signalId] ?? [];
  // 'off' y 'missing' una vez por semáforo; 'green' una vez por parada (la tarjeta se quita al arrancar).
  if (done.includes(kind)) return false;
  const s = watched.find((w) => w.id === card.signalId);
  if (!s) return false;
  // El verde es de una aproximación concreta: sin rumbo de llegada no se sabe cuál.
  if (kind === 'green' && lastHeading === null) return false;
  noteMarked(card.signalId, kind);
  noteHelped(card.signalId);
  if (crowdActive()) {
    collector.addMark({
      signalId: s.id,
      lat: s.lat,
      lon: s.lon,
      approachHeading: Math.round(lastHeading ?? 0) % 360,
      t: now,
      kind,
    });
  }
  return true;
}

/** Fin del trayecto (llegada o "Terminar"): recorta y sube en segundo plano. */
export function crowdEndTrip(): void {
  watcher.reset();
  stops.reset();
  lastSignalsRef = null;
  watched = [];
  lastHeading = null;
  if (tripStarted) closeHelpTrip(crowdActive());
  tripStarted = false;
  if (!crowdActive()) {
    collector.discard();
    return;
  }
  crowdUploader.enqueue(collector.finish());
}
