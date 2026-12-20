import { Platform } from 'react-native';
import { create } from 'zustand';
import type { Trace } from './trace';

/** Límite para no llenar la memoria: ~1 h a 20 Hz de acelerómetro. */
const MAX_MOTION = 72_000;

interface RecorderState {
  recording: boolean;
  gpsCount: number;
  startedAt: number | null;
  start: () => void;
  stop: () => void;
}

let gps: Trace['gps'] = [];
let motion: Trace['motion'] = [];

export const useTraceRecorder = create<RecorderState>((set) => ({
  recording: false,
  gpsCount: 0,
  startedAt: null,
  start: () => {
    gps = [];
    motion = [];
    set({ recording: true, gpsCount: 0, startedAt: Date.now() });
  },
  stop: () => set({ recording: false }),
}));

export function recordGps(s: Trace['gps'][number]): void {
  if (!useTraceRecorder.getState().recording) return;
  gps.push(s);
  if (gps.length % 5 === 0) useTraceRecorder.setState({ gpsCount: gps.length });
}

export function recordMotion(s: Trace['motion'][number]): void {
  if (!useTraceRecorder.getState().recording || motion.length >= MAX_MOTION) return;
  motion.push(s);
}

export function hasRecordedTrace(): boolean {
  return gps.length > 0;
}

/**
 * Descarga la traza como JSON (formato de test/fixtures/traces).
 * Solo guarda velocidad, precisión y acelerómetro: ninguna coordenada.
 */
export function exportTrace(): boolean {
  if (gps.length === 0) return false;
  const startedAt = useTraceRecorder.getState().startedAt ?? Date.now();
  const trace: Trace = {
    meta: {
      name: `traza-${new Date(startedAt).toISOString().slice(0, 16).replace(':', '')}`,
      recordedAt: new Date(startedAt).toISOString(),
      device: Platform.OS,
    },
    gps,
    motion,
  };
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    const blob = new Blob([JSON.stringify(trace)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${trace.meta.name}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return true;
  }
  // Nativo: se añadirá compartir archivo en la migración a iOS/Android.
  return false;
}
