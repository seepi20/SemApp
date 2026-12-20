import type { SignalColor } from '@semapp/shared';
import type { GroupPhase, IntersectionPhases } from '../official/types';
import type { FieldsFormat } from './schema';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Valor en una ruta con puntos ("data.items"); "" devuelve el propio valor. */
export function getPath(v: unknown, path: string): unknown {
  if (!path) return v;
  let cur: unknown = v;
  for (const k of path.split('.')) {
    if (!isObj(cur) && !Array.isArray(cur)) return undefined;
    cur = (cur as Obj)[k];
  }
  return cur;
}

function toEpoch(v: unknown, unit: 'epoch_ms' | 'epoch_s' | 'iso'): number | null {
  if (unit === 'iso') {
    if (typeof v !== 'string') return null;
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  return unit === 'epoch_s' ? n * 1000 : n;
}

/** Instante de fin de fase según `timeUnit`. Los relativos se cuentan desde la hora del dato. */
function endTime(v: unknown, f: FieldsFormat, ref: number): number | null {
  switch (f.timeUnit) {
    case 'seconds_left':
    case 'tenths_left': {
      const n = typeof v === 'string' && v.trim() ? Number(v) : v;
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return null;
      return ref + n * (f.timeUnit === 'seconds_left' ? 1000 : 100);
    }
    default:
      return toEpoch(v, f.timeUnit);
  }
}

export function mapState(raw: unknown, stateMap: Record<string, SignalColor>): SignalColor {
  if (raw === undefined || raw === null) return 'unknown';
  // Solo lo que el JSON de la ciudad declara; cualquier otro valor → 'unknown'.
  return Object.prototype.hasOwnProperty.call(stateMap, String(raw)) ? stateMap[String(raw)] : 'unknown';
}

/**
 * Feed por campos → fases por cruce. Si el feed solo da un fin (`likelyEndTime`),
 * se toma como exacto (min = max): así lo declara el ayuntamiento al no mapear
 * min/max en su JSON.
 */
export function translateFields(payload: unknown, f: FieldsFormat, receivedAt: number): IntersectionPhases[] {
  const at = getPath(payload, f.itemsPath);
  const items = Array.isArray(at) ? at : isObj(at) ? [at] : [];
  const rootTs = f.timestamp ? toEpoch(getPath(payload, f.timestamp), f.timestampUnit ?? 'epoch_ms') : null;
  const byKey = new Map<string, { ts: number | null; groups: Map<number, GroupPhase> }>();
  for (const it of items) {
    if (!isObj(it)) continue;
    const idRaw = getPath(it, f.intersectionId);
    const gRaw = getPath(it, f.signalGroup);
    const group = typeof gRaw === 'string' && gRaw.trim() ? Number(gRaw) : gRaw;
    if ((typeof idRaw !== 'string' && typeof idRaw !== 'number') || typeof group !== 'number' || !Number.isInteger(group)) continue;
    const key = String(idRaw);
    const itemTs = f.timestamp ? (toEpoch(getPath(it, f.timestamp), f.timestampUnit ?? 'epoch_ms') ?? rootTs) : null;
    const ref = itemTs ?? receivedAt;
    const likely = endTime(getPath(it, f.likelyEndTime), f, ref);
    const min = f.minEndTime ? endTime(getPath(it, f.minEndTime), f, ref) : likely;
    const max = f.maxEndTime ? endTime(getPath(it, f.maxEndTime), f, ref) : likely;
    let e = byKey.get(key);
    if (!e) {
      e = { ts: itemTs, groups: new Map() };
      byKey.set(key, e);
    } else if (itemTs !== null) {
      // El cruce es tan viejo como su dato más viejo.
      e.ts = e.ts === null ? itemTs : Math.min(e.ts, itemTs);
    }
    e.groups.set(group, { state: mapState(getPath(it, f.state), f.stateMap), minEndTime: min, maxEndTime: max, likelyEndTime: likely });
  }
  return [...byKey].map(([key, e]) => ({ key, timestamp: e.ts, groups: e.groups }));
}
