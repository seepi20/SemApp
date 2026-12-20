import { create } from 'zustand';
import { storage } from '../lib/storage';

const CAL_KEY = 'semapp.speedCalibration';
export const CAL_MIN = 0.85;
export const CAL_MAX = 1.15;
/** Por encima de esto se considera que el coche está en marcha (modo conducción). */
export const MOVING_KMH = 5;

function loadCalibration(): number {
  const v = Number(storage.get(CAL_KEY));
  return Number.isFinite(v) && v >= CAL_MIN && v <= CAL_MAX ? v : 1;
}

interface SpeedState {
  /** km/h ya con la calibración aplicada; null = sin dato. */
  kmh: number | null;
  weakSignal: boolean;
  accelCalibrated: boolean;
  gpsAccuracy: number | null;
  calibration: number;
  publish: (r: {
    speed: number | null;
    weakSignal: boolean;
    accelCalibrated: boolean;
    gpsAccuracy: number | null;
  }) => void;
  setCalibration: (factor: number) => void;
}

export const useSpeedStore = create<SpeedState>((set, get) => ({
  kmh: null,
  weakSignal: true,
  accelCalibrated: false,
  gpsAccuracy: null,
  // Lo guardado se aplica tras crear el store (ver settingsStore, Fase 8).
  calibration: 1,
  publish: (r) => {
    const kmh = r.speed === null ? null : r.speed * 3.6 * get().calibration;
    const s = get();
    // Solo se notifica si cambia algo visible: menos renders.
    const rounded = kmh === null ? null : Math.round(kmh);
    const prevRounded = s.kmh === null ? null : Math.round(s.kmh);
    if (
      rounded === prevRounded &&
      r.weakSignal === s.weakSignal &&
      r.accelCalibrated === s.accelCalibrated &&
      r.gpsAccuracy === s.gpsAccuracy
    ) {
      return;
    }
    set({
      kmh,
      weakSignal: r.weakSignal,
      accelCalibrated: r.accelCalibrated,
      gpsAccuracy: r.gpsAccuracy,
    });
  },
  setCalibration: (factor) => {
    const f = Math.min(CAL_MAX, Math.max(CAL_MIN, factor));
    storage.set(CAL_KEY, String(f));
    set({ calibration: f });
  },
}));
useSpeedStore.setState({ calibration: loadCalibration() });

/** Selector: ¿el coche está en marcha? (para bloquear teclado y menús). */
export const selectIsMoving = (s: SpeedState): boolean => (s.kmh ?? 0) > MOVING_KMH;
