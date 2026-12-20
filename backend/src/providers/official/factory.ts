import type { AppMode } from '../../config';
import { dgt30ConfigFromEnv, type Dgt30EnvResult } from '../dgt30/config';
import { DGT30Provider } from '../dgt30/DGT30Provider';
import { loadCities } from '../municipal/loadCities';
import { MunicipalProvider, resolveCity, type ResolvedCity } from '../municipal/MunicipalProvider';
import { disabledStatus, type OfficialProvider } from './base';
import type { OfficialStatus } from './types';

export type CityEntry = { id: string; ok: true; resolved: ResolvedCity } | { id: string; ok: false; reason: string };

/** Lo que el arranque sabe de las fuentes oficiales (secretos solo en memoria). */
export interface OfficialConfig {
  dgt30: Dgt30EnvResult;
  citiesDir: string;
  cities: CityEntry[];
}

export function officialConfigFromEnv(env: NodeJS.ProcessEnv, mode: AppMode, citiesDir: string): OfficialConfig {
  const cities: CityEntry[] = loadCities(citiesDir).map((l) => {
    if (!l.ok) return { id: l.id, ok: false, reason: l.reason };
    if (!l.city.enabled) return { id: l.city.id, ok: false, reason: 'desactivada en su JSON (enabled: false)' };
    const r = resolveCity(l.city, env);
    if (!r.ok) return { id: l.city.id, ok: false, reason: r.reason };
    if (mode === 'production') {
      const insecure = [r.value.feedUrl, r.value.topologyUrl].some((u) => u && /^(http|ws|mqtt):/i.test(u));
      if (insecure) return { id: l.city.id, ok: false, reason: 'en producción las URLs deben ir cifradas (https, wss, mqtts)' };
    }
    return { id: l.city.id, ok: true, resolved: r.value };
  });
  return { dgt30: dgt30ConfigFromEnv(env, mode), citiesDir, cities };
}

/**
 * Crea las fuentes oficiales que se pueden activar. Las que no (sin
 * credenciales, JSON roto, certificado ilegible…) quedan fuera del agregador
 * y aparecen en /health con el motivo. Nunca lanza.
 */
export function createOfficialProviders(cfg: OfficialConfig, now: () => number): { providers: OfficialProvider[]; disabled: OfficialStatus[] } {
  const providers: OfficialProvider[] = [];
  const disabled: OfficialStatus[] = [];
  // Ayuntamientos primero: misma prioridad que DGT 3.0, pero son la fuente directa.
  for (const c of cfg.cities) {
    const name = `municipal:${c.id}`;
    if (!c.ok) {
      disabled.push(disabledStatus(name, 'municipal', c.reason));
      continue;
    }
    try {
      providers.push(new MunicipalProvider(c.resolved, now));
    } catch (e) {
      disabled.push(disabledStatus(name, 'municipal', (e as Error).message));
    }
  }
  if (!cfg.dgt30.ok) disabled.push(disabledStatus('dgt30', 'dgt30', cfg.dgt30.reason));
  else {
    try {
      providers.push(new DGT30Provider(cfg.dgt30.config, now));
    } catch (e) {
      disabled.push(disabledStatus('dgt30', 'dgt30', `no se pudo crear: ${(e as Error).message}`));
    }
  }
  return { providers, disabled };
}
