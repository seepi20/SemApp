/**
 * Medidas de rendimiento (Fase 8). Solo se activan en la web con `?perf=1`;
 * sin ese parámetro cada llamada es una comprobación de un booleano.
 *
 * En la consola: `__semappPerf.renders` (renders por componente) y
 * `__semappPerf.marks` (ms desde el inicio de la página).
 */
interface PerfData {
  renders: Record<string, number>;
  marks: Record<string, number>;
  /** Mapas creados, el último al final. */
  maps: unknown[];
}

const enabled =
  typeof location !== 'undefined' && typeof location.search === 'string' && /[?&]perf=1\b/.test(location.search);

const g = globalThis as unknown as { __semappPerf?: PerfData };
if (enabled) g.__semappPerf = { renders: {}, marks: {}, maps: [] };

export const perfEnabled = enabled;

/** Cuenta un render del componente `name`. */
export function countRender(name: string): void {
  if (!enabled) return;
  const r = g.__semappPerf!.renders;
  r[name] = (r[name] ?? 0) + 1;
}

/** Apunta la primera vez que ocurre algo (ms desde el inicio de la página). */
export function perfMark(name: string): void {
  if (!enabled) return;
  const m = g.__semappPerf!.marks;
  if (m[name] === undefined) m[name] = Math.round(performance.now());
}

/** Guarda el mapa recién creado para inspeccionarlo desde la consola. */
export function perfExposeMap(map: unknown): void {
  if (enabled) g.__semappPerf!.maps.push(map);
}
