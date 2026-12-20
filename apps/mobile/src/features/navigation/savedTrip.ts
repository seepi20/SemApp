import { storage } from '../../lib/storage';
import type { Place } from '../geocoding/photon';
import type { Route } from '../routing/types';

/**
 * Viaje en curso guardado (Fase 8, sin conexión). Si la app se cierra o se
 * recarga a mitad de ruta (en iPhone la PWA se cierra a menudo en segundo
 * plano) y no hay red, se puede reanudar: la ruta sale de aquí y los
 * semáforos de la caché de Overpass (7 días). Sin servidor, todos en
 * "sin datos" (unknown).
 */
export const TRIP_KEY = 'semapp.trip.v1';
/** Más viejo que esto ya no se ofrece. */
export const TRIP_MAX_AGE_MS = 12 * 3600_000;

export interface SavedTrip {
  v: 1;
  savedAt: number;
  destination: Place;
  route: Route;
}

export function saveTrip(destination: Place, route: Route, now = Date.now()): void {
  const trip: SavedTrip = { v: 1, savedAt: now, destination, route };
  try {
    storage.set(TRIP_KEY, JSON.stringify(trip));
  } catch {
    // Almacenamiento lleno o bloqueado: no es imprescindible.
  }
}

function isLngLat(x: unknown): boolean {
  return Array.isArray(x) && x.length === 2 && x.every((n) => typeof n === 'number' && Number.isFinite(n));
}

export function loadTrip(now = Date.now()): SavedTrip | null {
  let raw: string | null = null;
  try {
    raw = storage.get(TRIP_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const t = JSON.parse(raw) as Partial<SavedTrip>;
    const ok =
      t.v === 1 &&
      typeof t.savedAt === 'number' &&
      now - t.savedAt >= 0 &&
      now - t.savedAt <= TRIP_MAX_AGE_MS &&
      !!t.destination &&
      typeof t.destination.name === 'string' &&
      isLngLat(t.destination.coord) &&
      !!t.route &&
      Array.isArray(t.route.geometry) &&
      t.route.geometry.length >= 2 &&
      t.route.geometry.every(isLngLat) &&
      Array.isArray(t.route.steps);
    if (ok) return t as SavedTrip;
  } catch {
    // JSON roto: se descarta.
  }
  clearTrip();
  return null;
}

export function clearTrip(): void {
  try {
    storage.remove(TRIP_KEY);
  } catch {
    // nada
  }
}
