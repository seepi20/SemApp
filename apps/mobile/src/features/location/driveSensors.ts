import * as Location from 'expo-location';
import { DeviceMotion } from 'expo-sensors';
import { AppState, Platform, type NativeEventSubscription } from 'react-native';
import { useLocationStore } from '../../stores/locationStore';
import { selectIsNavigating, useNavStore } from '../../stores/navStore';
import { useSpeedStore } from '../../stores/speedStore';
import { GPS_PROFILES, GpsModePolicy, type GpsMode, type GpsProfile } from '../battery/gpsPolicy';
import { SpeedEngine } from '../speed/speedEngine';
import { recordGps, recordMotion } from '../speed/traceRecorder';
import { geoErrorText, requestWebLocation, watchWebLocation, type GeoPosition } from './webGeo';

/**
 * Arranca GPS y acelerómetro, los pasa al motor de velocidad y publica la
 * lectura. Un único arranque por sesión de app; `stopDriveSensors` lo para.
 *
 * Fase 8 (batería):
 * - El ritmo depende de la velocidad (battery/gpsPolicy.ts): 1 Hz en marcha
 *   o navegando; cada 3 s y menos preciso aparcado sin ruta.
 * - Con la app en segundo plano se para todo (el permiso es solo "mientras
 *   se usa la app") y se reanuda al volver.
 *
 * Todas las marcas de tiempo usan el reloj del móvil en el momento de
 * recibir el dato, para que GPS y acelerómetro estén en la misma escala.
 */
const engine = new SpeedEngine();
const policy = new GpsModePolicy();
let profile: GpsProfile = GPS_PROFILES.activo;
let locationSub: { remove: () => void } | null = null;
let motionSub: { remove: () => void } | null = null;
let publishTimer: ReturnType<typeof setInterval> | null = null;
let appStateSub: NativeEventSubscription | null = null;
let running = false;
let paused = false;
/** Cada (re)arranque del GPS invalida los anteriores que aún estén en vuelo. */
let generation = 0;

/** Modo actual del GPS (para Ajustes y pruebas). */
export function getGpsMode(): GpsMode {
  return profile.mode;
}

/**
 * Pide los permisos. En web (sobre todo iPhone) el del acelerómetro solo se
 * puede pedir dentro de un toque del usuario: por eso se llama desde el
 * botón "Entendido" del aviso inicial.
 */
export function requestSensorPermissions(): Promise<void> {
  // Las dos peticiones se lanzan YA, sin esperar nada antes: en iPhone el
  // permiso del acelerómetro solo vale si se pide en el mismo toque.
  const motion = requestMotion();
  const location = Platform.OS === 'web' ? requestLocationWeb() : requestLocationNative();
  return Promise.all([motion, location]).then(() => undefined);
}

async function requestMotion(): Promise<void> {
  const loc = useLocationStore.getState();
  try {
    // En web, requestPermissionsAsync va primero (sin await antes) por el toque de iPhone.
    const req = DeviceMotion.requestPermissionsAsync();
    const available = await DeviceMotion.isAvailableAsync();
    const { status } = await req;
    if (!available) loc.setMotion('unavailable');
    else loc.setMotion(status === 'granted' ? 'on' : 'denied');
  } catch {
    loc.setMotion('unavailable');
  }
}

async function requestLocationNative(): Promise<void> {
  const loc = useLocationStore.getState();
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    loc.setPermission(status === 'granted' ? 'granted' : 'denied');
  } catch {
    loc.setPermission('unavailable');
  }
}

/** Web: directamente con navigator.geolocation (ver webGeo.ts). Como mucho ~15 s. */
async function requestLocationWeb(): Promise<void> {
  const loc = useLocationStore.getState();
  const r = await requestWebLocation();
  if (r.result !== 'granted') {
    loc.setPermission(r.result === 'denied' ? 'denied' : 'unavailable');
    return;
  }
  loc.setPermission('granted');
  if (r.position) onPosition(r.position);
  else if (r.error) loc.setError(geoErrorText(r.error));
}

/** Una posición nueva (nativo o web). */
function onPosition(p: GeoPosition): void {
  // Con la simulación activa manda la posición simulada.
  const store = useLocationStore.getState();
  if (store.simulated) return;
  const t = Date.now();
  const sample = { t, speed: p.speed, accuracy: p.accuracy };
  engine.onGps(sample);
  recordGps(sample);
  if (store.error) store.setError(null);
  store.setFix({ lat: p.lat, lon: p.lon, accuracy: p.accuracy, speed: p.speed, course: p.heading, t });
}

async function startLocation(p: GpsProfile): Promise<void> {
  const gen = ++generation;
  locationSub?.remove();
  locationSub = null;
  let sub: { remove: () => void };
  if (Platform.OS === 'web') {
    // El navegador da las posiciones a su ritmo; el perfil solo decide la precisión.
    const stop = watchWebLocation(onPosition, (k) => {
      const store = useLocationStore.getState();
      if (k === 'denied') store.setPermission('denied');
      else if (k === 'unsupported') store.setPermission('unavailable');
      // Un timeout suelto con posición reciente no es un problema: no se enseña.
      else if (!store.fix || Date.now() - store.fix.t > 10_000) store.setError(geoErrorText(k));
    }, true);
    sub = { remove: stop };
  } else {
    sub = await Location.watchPositionAsync(
      {
        accuracy: p.accuracy === 'navigation' ? Location.Accuracy.BestForNavigation : Location.Accuracy.High,
        timeInterval: p.timeIntervalMs,
        distanceInterval: 0,
      },
      (pos) => {
        const { latitude, longitude, accuracy, speed, heading } = pos.coords;
        onPosition({
          lat: latitude,
          lon: longitude,
          accuracy: accuracy ?? null,
          speed: speed ?? null,
          heading: heading !== null && heading !== undefined && heading >= 0 ? heading : null,
        });
      },
      (reason) => useLocationStore.getState().setError(String(reason)),
    );
  }
  // Si mientras tanto se paró o se cambió de perfil, esta suscripción sobra.
  if (gen !== generation || paused || !running) sub.remove();
  else locationSub = sub;
}

function startMotion(p: GpsProfile): void {
  motionSub?.remove();
  motionSub = null;
  if (useLocationStore.getState().motion !== 'on') return;
  DeviceMotion.setUpdateInterval(p.motionIntervalMs);
  motionSub = DeviceMotion.addListener((m) => {
    const a = m.acceleration;
    if (!a) return;
    const t = Date.now();
    engine.onMotion({ t, accel: { x: a.x, y: a.y, z: a.z } });
    recordMotion({ t, x: a.x, y: a.y, z: a.z });
  });
}

function startPublish(p: GpsProfile): void {
  if (publishTimer) clearInterval(publishTimer);
  publishTimer = setInterval(() => {
    if (useLocationStore.getState().simulated) return;
    const now = Date.now();
    const reading = engine.read(now);
    useSpeedStore.getState().publish(reading);
    const kmh = reading.speed === null ? null : reading.speed * 3.6;
    const next = policy.update(now, kmh, selectIsNavigating(useNavStore.getState()));
    if (next !== profile.mode) applyProfile(GPS_PROFILES[next]);
  }, p.publishMs);
}

function applyProfile(p: GpsProfile): void {
  profile = p;
  engine.setExpectedGap(p.expectedGapMs);
  if (!running || paused) return;
  startLocation(p).catch((e) => useLocationStore.getState().setError(e instanceof Error ? e.message : String(e)));
  startMotion(p);
  startPublish(p);
}

function stopAll(): void {
  generation++;
  locationSub?.remove();
  motionSub?.remove();
  if (publishTimer) clearInterval(publishTimer);
  locationSub = null;
  motionSub = null;
  publishTimer = null;
}

export async function startDriveSensors(): Promise<void> {
  if (running) return;
  if (useLocationStore.getState().permission !== 'granted') return;
  running = true;
  paused = AppState.currentState === 'background';
  policy.reset();
  profile = GPS_PROFILES.activo;
  engine.setExpectedGap(profile.expectedGapMs);

  appStateSub = AppState.addEventListener('change', (state) => {
    if (state === 'background' && !paused) {
      paused = true;
      stopAll();
    } else if (state === 'active' && paused) {
      paused = false;
      // Al volver puede haber cambiado todo: se empieza en activo.
      policy.reset();
      applyProfile(GPS_PROFILES.activo);
    }
  });

  if (paused) return;
  try {
    await startLocation(profile);
    startMotion(profile);
    startPublish(profile);
  } catch (e) {
    useLocationStore.getState().setError(e instanceof Error ? e.message : String(e));
  }
}

export function stopDriveSensors(): void {
  running = false;
  paused = false;
  appStateSub?.remove();
  appStateSub = null;
  stopAll();
  engine.reset();
  policy.reset();
}

export const isWeb = Platform.OS === 'web';

/**
 * "Reintentar" (dentro de un toque): vuelve a pedir la ubicación y, si ya se
 * tiene, arranca los sensores. Si el usuario la bloqueó, el navegador no vuelve
 * a preguntar: hay que permitirla en sus ajustes (lo dice la pantalla).
 */
export async function retryLocation(): Promise<void> {
  useLocationStore.getState().setError(null);
  await requestSensorPermissions();
  if (running) {
    if (!paused) applyProfile(profile);
  } else {
    await startDriveSensors();
  }
}
