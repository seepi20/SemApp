import { create } from 'zustand';
import { makeRouteLine, type LngLat, type RouteLine } from '../../lib/geo';
import { env } from '../../config/env';
import type { Route } from '../routing/types';
import { signalsOnRoute, speedLimitAt, upcomingSignals, type RouteSignal, type UpcomingSignal } from './onRoute';
import { fetchRouteOsmData, type SpeedWay } from './overpass';
import { liveSignals } from '../sync/liveSignals';
import { signalWindow } from './window';

interface SignalState {
  status: 'idle' | 'loading' | 'ok' | 'error';
  /** Semáforos de la ruta vigente, ordenados. */
  signals: RouteSignal[];
  /** Próximos 3 (solo navegando). */
  upcoming: UpcomingSignal[];
  /** km/h de la vía actual según OSM (null = sin dato). */
  speedLimit: number | null;
}

export const useSignalStore = create<SignalState>(() => ({
  status: 'idle',
  signals: [],
  upcoming: [],
  speedLimit: null,
}));

let currentRoute: Route | null = null;
/** Última posición sobre la ruta, para calcular los próximos en cuanto llegan los datos. */
let last: { along: number; coord: LngLat; heading: number | null } | null = null;
const getLast = () => last;
let ways: SpeedWay[] = [];
let line: RouteLine | null = null;
let abort: AbortController | null = null;

/** Carga semáforos y límites de la ruta (una vez por ruta; caché 7 días). */
export async function loadSignalsForRoute(route: Route): Promise<void> {
  if (route === currentRoute && useSignalStore.getState().status !== 'error') return;
  abort?.abort();
  const ctl = new AbortController();
  abort = ctl;
  currentRoute = route;
  ways = [];
  line = null;
  last = null;
  useSignalStore.setState({ status: 'loading', signals: [], upcoming: [], speedLimit: null });
  try {
    const data = await fetchRouteOsmData(route.geometry, { signal: ctl.signal });
    if (ctl.signal.aborted || currentRoute !== route) return;
    ways = data.ways;
    line = makeRouteLine(route.geometry);
    const signals = signalsOnRoute(line, data.signals);
    useSignalStore.setState({ status: 'ok', signals });
    // (puede haberse fijado mientras se esperaba la red)
    const l = getLast();
    if (l) updateSignalProgress(l.along, l.coord, l.heading);
  } catch {
    if (ctl.signal.aborted || currentRoute !== route) return;
    // Sin semáforos se puede navegar igual: solo se avisa en el panel.
    useSignalStore.setState({ status: 'error' });
  }
}

/** Llamar con cada lectura del GPS durante la navegación. */
export function updateSignalProgress(along: number, coord: LngLat, heading: number | null): void {
  last = { along, coord, heading };
  const s = useSignalStore.getState();
  const upcoming = upcomingSignals(s.signals, along);
  const speedLimit = speedLimitAt(ways, coord, heading);
  const same =
    speedLimit === s.speedLimit &&
    upcoming.length === s.upcoming.length &&
    upcoming.every((u, i) => u.id === s.upcoming[i].id && Math.round(u.distance / 5) === Math.round(s.upcoming[i].distance / 5) && u.approach === s.upcoming[i].approach);
  if (!same) useSignalStore.setState({ upcoming, speedLimit });

  // Fase 4: estado vivo solo de la ventana de 2,5 km que hay por delante.
  if (env.signalsWsUrl && line) {
    liveSignals.start(env.signalsWsUrl);
    liveSignals.setWindow({ lat: coord[1], lon: coord[0] }, signalWindow(s.signals, line, along));
  }
}

export function clearSignals(): void {
  abort?.abort();
  abort = null;
  last = null;
  currentRoute = null;
  ways = [];
  line = null;
  liveSignals.stop();
  useSignalStore.setState({ status: 'idle', signals: [], upcoming: [], speedLimit: null });
}
