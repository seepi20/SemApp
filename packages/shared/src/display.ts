import { applyAccuracyRules } from './accuracy';
import type { SignalApproachState, SignalColor, SignalSource } from './types';

export type SignalDisplay =
  | { kind: 'unknown' }
  | {
      kind: 'known';
      color: Exclude<SignalColor, 'unknown'>;
      /** Segundos que faltan (valor probable), ≥ 0. */
      seconds: number;
      /** true = se muestra "≈" delante (estimado, o simulado con margen). Lo oficial nunca. */
      approximate: boolean;
      source: SignalSource;
      /** Texto listo: "12" o "≈12". */
      text: string;
    };

/**
 * Lo que enseña el panel para un semáforo en este instante (hora del servidor).
 * Se llama cada segundo en local y con cada mensaje nuevo.
 * `null` (sin dato, sin backend o sin conexión) → unknown.
 */
export function signalDisplay(s: SignalApproachState | null | undefined, serverNow: number): SignalDisplay {
  if (!s) return { kind: 'unknown' };
  const v = applyAccuracyRules(s, serverNow);
  if (v.state === 'unknown' || v.likelyEndTime === null || v.minEndTime === null || v.maxEndTime === null) {
    return { kind: 'unknown' };
  }
  const seconds = Math.max(0, Math.ceil((v.likelyEndTime - serverNow) / 1000));
  // Lo oficial (DGT 3.0, ayuntamientos) se muestra siempre con número sólido:
  // es la predicción de la propia central (likelyTime). Fase 6.
  // Lo estimado (colaborativo) siempre lleva "≈": nunca se presenta como exacto.
  // El simulador lleva "≈" si min ≠ max (comparado al segundo).
  const approximate =
    v.source === 'estimate' ||
    (v.source !== 'official' && Math.round(v.minEndTime / 1000) !== Math.round(v.maxEndTime / 1000));
  return {
    kind: 'known',
    color: v.state,
    seconds,
    approximate,
    source: v.source,
    text: `${approximate ? '≈' : ''}${seconds}`,
  };
}

const COLOR_ES: Record<Exclude<SignalColor, 'unknown'>, string> = { green: 'verde', amber: 'ámbar', red: 'rojo' };

/** Frase para lectores de pantalla. */
export function describeDisplay(d: SignalDisplay): string {
  if (d.kind === 'unknown') return 'sin datos';
  const secs = `${d.approximate ? 'unos ' : ''}${d.seconds} segundo${d.seconds === 1 ? '' : 's'}`;
  const src = d.source === 'mock' ? ', simulado' : d.source === 'estimate' ? ', estimado' : '';
  return `${COLOR_ES[d.color]}, cambia en ${secs}${src}`;
}
