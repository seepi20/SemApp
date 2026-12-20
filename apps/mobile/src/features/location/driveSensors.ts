import * as Location from 'expo-location';
import { DeviceMotion } from 'expo-sensors';
import { AppState, Platform, type NativeEventSubscription } from 'react-native';
import { useLocationStore } from '../../stores/locationStore';
import { selectIsNavigating, useNavStore } from '../../stores/navStore';
import { useSpeedStore } from '../../stores/speedStore';
import { GPS_PROFILES, GpsModePolicy, type GpsMode, type GpsProfile } from '../battery/gpsPolicy';
import { SpeedEngine } from '../speed/speedEngine';
import { recordGps, recordMotion } from '../speed/traceRecorder';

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
let locationSub: Location.LocationSubscription | null = null;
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
export async function requestSensorPermissions(): Promise<void> {
  const loc = useLocationStore.getState();
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    loc.setPermission(status === 'granted' ? 'granted' : 'denied');
  } catch {
    loc.setPermission('unavailable');
  }
  try {
    const available = await DeviceMotion.isAvailableAsync();
    if (!available) {
      loc.setMotion('unavailable');
      return;
    }
    const { status } = await DeviceMotion.requestPermissionsAsync();
    loc.setMotion(status === 'granted' ? 'on' : 'denied');
  } catch {
    loc.setMotion('unavailable');
  }
}

async function startLocation(p: GpsProfile): Promise<void> {
  const gen = ++generation;
  locationSub?.remove();
  locationSub = null;
  const sub = await Location.watchPositionAsync(
    {
      accuracy: p.accuracy === 'navigation' ? Location.Accuracy.BestForNavigation : Location.Accuracy.High,
      timeInterval: p.timeIntervalMs,
      distanceInterval: 0,
    },
    (pos) => {
      // Con la simulación activa manda la posición simulada.
      if (useLocationStore.getState().simulated) return;
      const t = Date.now();
      const { latitude, longitude, accuracy, speed, heading } = pos.coords;
      const sample = { t, speed: speed ?? null, accuracy: accuracy ?? null };
      engine.onGps(sample);
      recordGps(sample);
      useLocationStore.getState().setFix({
        lat: latitude,
        lon: longitude,
        accuracy: accuracy ?? null,
        speed: speed ?? null,
        course: heading !== null && heading !== undefined && heading >= 0 ? heading : null,
        t,
      });
    },
    (reason) => useLocationStore.getState().setError(String(reason)),
  );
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
