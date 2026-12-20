/**
 * Geolocalización en la web sin pasar por expo-location.
 *
 * Por qué: expo-location (web) pregunta antes `navigator.permissions.query`,
 * que no existe en todos los navegadores (iPhone antiguos, algunas PWA): si
 * falla, da la ubicación por "no disponible" sin llegar a pedirla. Además
 * espera la primera posición sin límite de tiempo y su `watchPosition` no
 * avisa de los errores. Aquí se usa `navigator.geolocation` directamente.
 */

export type GeoErrorKind = 'denied' | 'unavailable' | 'timeout' | 'unsupported';

export interface GeoPosition {
  lat: number;
  lon: number;
  accuracy: number | null;
  speed: number | null;
  heading: number | null;
}

/** Lo que tarda como mucho en contestar la primera petición. */
export const FIRST_FIX_TIMEOUT_MS = 15_000;

interface GeoLike {
  getCurrentPosition: Geolocation['getCurrentPosition'];
  watchPosition: Geolocation['watchPosition'];
  clearWatch: Geolocation['clearWatch'];
}

function geo(): GeoLike | null {
  const g = typeof navigator !== 'undefined' ? (navigator as { geolocation?: GeoLike }).geolocation : undefined;
  return g ?? null;
}

export function toPosition(p: GeolocationPosition): GeoPosition {
  const c = p.coords;
  return {
    lat: c.latitude,
    lon: c.longitude,
    accuracy: Number.isFinite(c.accuracy) ? c.accuracy : null,
    speed: c.speed !== null && Number.isFinite(c.speed) && c.speed >= 0 ? c.speed : null,
    heading: c.heading !== null && Number.isFinite(c.heading) && c.heading >= 0 ? c.heading : null,
  };
}

export function errorKind(e: { code: number }): GeoErrorKind {
  if (e.code === 1) return 'denied';
  if (e.code === 3) return 'timeout';
  return 'unavailable';
}

/** Texto corto para la pantalla. */
export function geoErrorText(k: GeoErrorKind): string {
  switch (k) {
    case 'denied':
      return 'Sin permiso de ubicación';
    case 'unsupported':
      return 'Este navegador no da la ubicación';
    case 'timeout':
      return 'El GPS tarda en responder…';
    default:
      return 'Ubicación no disponible (¿GPS apagado?)';
  }
}

/**
 * Pide el permiso (sale el aviso del navegador si hace falta) y la primera
 * posición. Nunca se queda esperando más de FIRST_FIX_TIMEOUT_MS.
 * - 'granted' con posición, o sin ella si el GPS aún no tiene señal (timeout);
 * - 'denied' si el usuario lo rechazó (o lo tiene bloqueado);
 * - 'unsupported' si el navegador no tiene geolocalización (o no es https).
 */
export function requestWebLocation(
  g: GeoLike | null = geo(),
): Promise<{ result: 'granted'; position: GeoPosition | null; error: GeoErrorKind | null } | { result: 'denied' | 'unsupported' }> {
  if (!g) return Promise.resolve({ result: 'unsupported' });
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: Parameters<typeof resolve>[0]) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(v);
    };
    // Por si el navegador no llega a llamar a ninguno de los dos (pasa en algunos).
    const timer = setTimeout(() => finish({ result: 'granted', position: null, error: 'timeout' }), FIRST_FIX_TIMEOUT_MS + 2000);
    try {
      g.getCurrentPosition(
        (p) => finish({ result: 'granted', position: toPosition(p), error: null }),
        (e) => {
          const k = errorKind(e);
          finish(k === 'denied' ? { result: 'denied' } : { result: 'granted', position: null, error: k });
        },
        { enableHighAccuracy: true, timeout: FIRST_FIX_TIMEOUT_MS, maximumAge: 10_000 },
      );
    } catch {
      finish({ result: 'unsupported' });
    }
  });
}

/** Sigue la posición. Devuelve la función para pararlo. */
export function watchWebLocation(
  onPosition: (p: GeoPosition) => void,
  onError: (k: GeoErrorKind) => void,
  highAccuracy: boolean,
  g: GeoLike | null = geo(),
): () => void {
  if (!g) {
    onError('unsupported');
    return () => {};
  }
  const id = g.watchPosition(
    (p) => onPosition(toPosition(p)),
    (e) => onError(errorKind(e)),
    { enableHighAccuracy: highAccuracy, maximumAge: 0, timeout: 30_000 },
  );
  return () => g.clearWatch(id);
}
