import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { citySchema, type CityConfig } from './schema';

export type CityLoad = { file: string; ok: true; city: CityConfig } | { file: string; ok: false; id: string; reason: string };

/**
 * Lee config/cities/*.json. Los `*.example.json` (ciudades ficticias de
 * ejemplo) nunca se cargan. Un archivo roto desactiva solo esa ciudad.
 */
export function loadCities(dir: string): CityLoad[] {
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json') && !f.endsWith('.example.json')).sort();
  } catch {
    return []; // sin carpeta = sin ayuntamientos
  }
  return files.map((file) => parseCityFile(join(dir, file), file));
}

export function parseCityFile(fullPath: string, file = fullPath): CityLoad {
  const id = file.replace(/^.*[\\/]/, '').replace(/\.json$/, '');
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    return { file, ok: false, id, reason: `JSON no válido: ${(e as Error).message}` };
  }
  const r = citySchema.safeParse(raw);
  if (!r.success) {
    const issues = r.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(raíz)'}: ${i.message}`);
    return { file, ok: false, id, reason: `configuración no válida — ${issues.join('; ')}` };
  }
  return { file, ok: true, city: r.data };
}
