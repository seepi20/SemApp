import { Platform } from 'react-native';
import {
  bearing,
  destination,
  makeRouteLine,
  pointAtDistance,
  projectOnRoute,
  type LngLat,
  type RouteLine,
} from '../../lib/geo';
import { useLocationStore } from '../../stores/locationStore';
import { useNavStore } from '../../stores/navStore';
import { useSignalStore } from '../signals/service';
import { useSpeedStore } from '../../stores/speedStore';
import { RECORDED_START } from '../routing/demo';
import type { Route } from '../routing/types';

/**
 * Conducción simulada para probar la navegación sin salir de casa: mueve una
 * posición falsa por la ruta a velocidad fija y publica velocidad, como si
 * fuera el GPS. Con `?sim=1` se aparca al principio del Paseo del Parque
 * (Málaga): con destino "Puente de Tetuán" sale la ruta real del proveedor
 * (o la grabada por la Alameda si ningún servidor de rutas responde).
 */
const TICK_MS = 1000;
let timer: ReturnType<typeof setInterval> | null = null;
let pos: LngLat | null = null;
let detourTicks = 0;
let detourBearing = 0;
let speedMs = 40 / 3.6;
let cache: { route: Route; line: RouteLine } | null = null;
/** "Parar en semáforo": frena antes del próximo y espera parado (con GPS) hasta "Arrancar". */
let stopAtSignal = false;
let holding = false;

function publish(p: LngLat, speed: number, course: number | null): void {
  pos = p;
  useLocationStore.getState().setFix({ lat: p[1], lon: p[0], accuracy: 5, speed, course, t: Date.now() });
  useSpeedStore.getState().publish({ speed, weakSignal: false, accelCalibrated: false, gpsAccuracy: 5 });
}

/** ¿La dirección pide modo simulación? (?sim=1) */
export function simRequestedByUrl(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).has('sim');
}

/** Activa la posición simulada, parada en `at` (por defecto el centro inicial). */
export function simPark(at: LngLat = RECORDED_START): void {
  stopSimDrive();
  useLocationStore.getState().setSimulated(true);
  publish(at, 0, null);
}

export function isSimDriving(): boolean {
  return timer !== null;
}

/** Empieza a "conducir" por la ruta vigente de navStore. */
export function startSimDrive(kmh = 40): void {
  stopSimDrive();
  speedMs = kmh / 3.6;
  stopAtSignal = false;
  holding = false;
  useLocationStore.getState().setSimulated(true);
  const fix = useLocationStore.getState().fix;
  const route = useNavStore.getState().route;
  pos = fix ? [fix.lon, fix.lat] : (route?.geometry[0] ?? null);
  timer = setInterval(tick, TICK_MS);
}

export function stopSimDrive(): void {
  if (timer) clearInterval(timer);
  timer = null;
  detourTicks = 0;
  stopAtSignal = false;
  holding = false;
  if (pos && useLocationStore.getState().simulated) publish(pos, 0, null);
}

/** Para en el próximo semáforo de la ruta, como en un rojo (para probar los aportes). */
export function simStopAtNextSignal(): void {
  if (timer) stopAtSignal = true;
}

/** Arranca otra vez tras "Parar en semáforo". */
export function simResume(): void {
  stopAtSignal = false;
  holding = false;
}

export function isSimHolding(): boolean {
  return stopAtSignal || holding;
}

/** Se sale de la ruta unos 100 m en perpendicular (para probar el recálculo). */
export function simDetour(): void {
  const route = useNavStore.getState().route;
  if (!route || !pos) return;
  const line = lineFor(route);
  const pr = projectOnRoute(line, pos);
  const a = line.points[pr.segment];
  const b = line.points[pr.segment + 1];
  detourBearing = (bearing(a, b) + 90) % 360;
  detourTicks = Math.ceil(100 / speedMs);
}

function lineFor(route: Route): RouteLine {
  if (cache?.route !== route) cache = { route, line: makeRouteLine(route.geometry) };
  return cache.line;
}

function tick(): void {
  const route = useNavStore.getState().route;
  if (!route || !pos) return;
  if (detourTicks > 0) {
    detourTicks--;
    publish(destination(pos, detourBearing, speedMs), speedMs, detourBearing);
    return;
  }
  // Parado ante el semáforo: el GPS sigue dando la misma posición a 0 km/h.
  if (holding) {
    publish(pos, 0, null);
    return;
  }
  const line = lineFor(route);
  const pr = projectOnRoute(line, pos);
  // Si está lejos de la ruta (tras un desvío sin recálculo), vuelve a ella.
  const target = pr.offset > 30 ? pr.along : pr.along + speedMs;
  if (stopAtSignal) {
    const next = useSignalStore.getState().upcoming.find((u) => u.distance > 6);
    if (next && next.distance - 6 <= speedMs) {
      // Se queda 6 m antes de la línea.
      holding = true;
      publish(pointAtDistance(line, pr.along + next.distance - 6).point, 0, null);
      return;
    }
  }
  if (target >= line.length - 0.5 || useNavStore.getState().status === 'arrived') {
    publish(line.points[line.points.length - 1], 0, null);
    stopSimDrive();
    return;
  }
  const next = pointAtDistance(line, target).point;
  publish(next, speedMs, bearing(pos, next));
}
