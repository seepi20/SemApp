import * as Speech from 'expo-speech';
import { useNavStore } from '../../stores/navStore';

/**
 * Voz de la navegación (expo-speech; en la PWA usa la síntesis del
 * navegador). Español de España. Una frase nueva del giro a giro corta la
 * anterior: lo último siempre es lo más urgente.
 *
 * Fase 7: los avisos de semáforos tienen menos prioridad. Nunca cortan una
 * indicación: si el giro a giro está hablando, esperan (speakSignal → false).
 */

/** Hasta cuándo (Date.now) se supone que suena la última indicación. */
let navBusyUntil = 0;
let signalBusyUntil = 0;

/** Duración aproximada de una frase en voz (es-ES a velocidad 1). */
export function speechMs(text: string): number {
  return 700 + text.length * 70;
}

export function speak(text: string): void {
  if (!text || useNavStore.getState().muted) return;
  try {
    Speech.stop();
    Speech.speak(text, { language: 'es-ES', rate: 1.0, pitch: 1.0 });
    navBusyUntil = Date.now() + speechMs(text);
    signalBusyUntil = 0;
  } catch {
    // Sin voz disponible: la pantalla sigue mostrando la maniobra.
  }
}

/** ¿Se puede decir ahora un aviso de semáforo sin pisar nada? */
export function voiceFree(now = Date.now()): boolean {
  return now >= navBusyUntil && now >= signalBusyUntil;
}

/** Aviso de semáforo: solo si no suena nada. Devuelve si se ha dicho. */
export function speakSignal(text: string): boolean {
  if (!text || useNavStore.getState().muted || !voiceFree()) return false;
  try {
    Speech.speak(text, { language: 'es-ES', rate: 1.0, pitch: 1.0 });
    signalBusyUntil = Date.now() + speechMs(text);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking(): void {
  navBusyUntil = 0;
  signalBusyUntil = 0;
  try {
    Speech.stop();
  } catch {
    // nada
  }
}
