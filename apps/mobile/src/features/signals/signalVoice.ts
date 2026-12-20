import type { SignalDisplay } from '@semapp/shared';
import type { Units } from '../../lib/units';
import { speakDistance } from '../../lib/units';
import { announceDistances } from '../navigation/tracker';

/**
 * Avisos de voz de semáforos (Fase 7, opcionales):
 * "Semáforo en rojo a 200 metros, cambia en 12 segundos".
 *
 * - Nunca con un dato 'unknown': sin dato fiable no se dice nada.
 * - Lo estimado se dice como estimado (y lo simulado, como simulado).
 * - Una vez por semáforo y sin pisar el giro a giro: si una indicación está
 *   sonando o va a sonar en los próximos segundos, el aviso espera.
 */

const COLOR_ES = { green: 'verde', amber: 'ámbar', red: 'rojo' } as const;

/** Más cerca de esto ya no se avisa (se está encima del cruce). */
export const ALERT_MIN_M = 40;

/** Distancia a la que se avisa según la velocidad (m/s): ~14 s antes, entre 120 y 300 m. */
export function alertDistance(speed: number | null): number {
  return Math.min(300, Math.max(120, Math.max(0, speed ?? 0) * 14));
}

/** Frase del aviso, o null si no hay dato fiable. */
export function signalPhrase(d: SignalDisplay, distanceM: number, units: Units = 'metric'): string | null {
  if (d.kind !== 'known') return null;
  let s = `Semáforo en ${COLOR_ES[d.color]} a ${speakDistance(distanceM, units)}`;
  if (d.seconds > 0) {
    s += `, cambia en ${d.approximate ? 'unos ' : ''}${d.seconds} ${d.seconds === 1 ? 'segundo' : 'segundos'}`;
  }
  if (d.source === 'estimate') s += ', estimado';
  else if (d.source === 'mock') s += ', simulado';
  return s;
}

/** Segundos que dura, más o menos, decir una frase (para no solaparse). */
export const SIGNAL_ALERT_SECONDS = 5;

/**
 * ¿Hay silencio del giro a giro durante los próximos `seconds`? Falso si algún
 * umbral de aviso de la maniobra (lejos, cerca, ya) se cruzará en ese rato.
 */
export function navQuietFor(distanceToManeuver: number | null, speed: number | null, seconds = SIGNAL_ALERT_SECONDS): boolean {
  if (distanceToManeuver === null) return true;
  const v = Math.max(0, speed ?? 0);
  const ahead = distanceToManeuver - v * seconds - 10; // 10 m de margen por el GPS
  const t = announceDistances(speed);
  return ![t.far, t.near, t.now].some((th) => th <= distanceToManeuver && th >= ahead);
}

export interface VoiceStepInput {
  /** Próximos semáforos, ordenados por distancia. */
  upcoming: readonly { id: string; distance: number }[];
  speed: number | null;
  display: (id: string) => SignalDisplay;
  /** false = ahora no se puede hablar (giro a giro sonando o a punto). */
  canSpeak: boolean;
  units?: Units;
}

export class SignalVoiceAlerts {
  private said = new Set<string>();

  reset(): void {
    this.said.clear();
  }

  /** Lo que hay que decir ahora (y queda marcado como dicho), o null. */
  step(input: VoiceStepInput): { id: string; text: string } | null {
    const trigger = alertDistance(input.speed);
    for (const u of input.upcoming) {
      if (this.said.has(u.id)) continue;
      if (u.distance < ALERT_MIN_M) {
        // Demasiado cerca: este ya no se avisa nunca.
        this.said.add(u.id);
        continue;
      }
      if (u.distance > trigger) return null;
      const text = signalPhrase(input.display(u.id), u.distance, input.units);
      // Sin dato fiable se espera (puede llegar); nunca se inventa.
      if (!text || !input.canSpeak) return null;
      this.said.add(u.id);
      return { id: u.id, text };
    }
    return null;
  }
}
