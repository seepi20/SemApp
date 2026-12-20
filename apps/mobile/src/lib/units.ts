/**
 * Unidades (Ajustes, Fase 7). Internamente todo va en metros y km/h; esto
 * solo cambia cómo se muestra y cómo se dice. Las señales de límite siguen en
 * km/h: son las de la carretera.
 */
export type Units = 'metric' | 'imperial';

const M_PER_MILE = 1609.344;
const FT_PER_M = 3.28084;

/** Velocidad mostrada en la unidad elegida. */
export function speedIn(kmh: number, units: Units): number {
  return units === 'imperial' ? kmh / 1.609344 : kmh;
}

export const speedUnit = (units: Units): string => (units === 'imperial' ? 'mph' : 'km/h');
export const speedUnitSpoken = (units: Units): string => (units === 'imperial' ? 'millas por hora' : 'kilómetros por hora');

const comma = (s: string) => s.replace('.', ',');

/** "350 m", "1,2 km", "25 km" | "500 ft", "0,3 mi". */
export function formatDistance(m: number, units: Units = 'metric'): string {
  if (units === 'imperial') {
    const mi = m / M_PER_MILE;
    if (mi < 0.1) return `${Math.round((m * FT_PER_M) / 50) * 50} ft`;
    return `${comma(mi < 10 ? mi.toFixed(1) : Math.round(mi).toString())} mi`;
  }
  if (m < 1000) return `${m < 100 ? Math.round(m / 5) * 5 : Math.round(m / 10) * 10} m`;
  const km = m / 1000;
  return `${comma(km < 10 ? km.toFixed(1) : Math.round(km).toString())} km`;
}

/** "200 metros", "1,5 kilómetros" | "600 pies", "0,5 millas". */
export function speakDistance(m: number, units: Units = 'metric'): string {
  if (units === 'imperial') {
    const mi = m / M_PER_MILE;
    if (mi < 0.1) return `${Math.max(50, Math.round((m * FT_PER_M) / 50) * 50)} pies`;
    const r = Math.round(mi * 10) / 10;
    return r === 1 ? '1 milla' : `${comma(String(r))} millas`;
  }
  if (m >= 950) {
    const km = Math.round(m / 100) / 10;
    return km === 1 ? '1 kilómetro' : `${comma(String(km))} kilómetros`;
  }
  const r = m >= 100 ? Math.round(m / 50) * 50 : Math.max(10, Math.round(m / 10) * 10);
  return `${r} metros`;
}
