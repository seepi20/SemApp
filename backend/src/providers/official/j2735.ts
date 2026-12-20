import { normalizeHeading, type SignalColor } from '@semapp/shared';
import { moyToEpoch, timeMarkToEpoch } from './timing';
import type { GroupPhase, IntersectionPhases, IntersectionTopology, TopologyApproach } from './types';

/**
 * SAE J2735 (y ETSI SPATEM/MAPEM, que lo reutiliza) codificado en JSON.
 *
 * Se aceptan los nombres ASN.1 con guion ("state-time-speed") y en camelCase
 * ("stateTimeSpeed"), y los enumerados como número o como nombre. Lo que no
 * se reconoce no se adivina: el grupo queda 'unknown' o el mensaje se descarta.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Primer campo presente entre varios nombres posibles. */
function pick(o: Obj, ...names: string[]): unknown {
  for (const n of names) if (o[n] !== undefined) return o[n];
  return undefined;
}

function list(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  // Algunas codificaciones envuelven las SEQUENCE OF en { "Nombre": [...] }.
  if (isObj(v)) {
    const arrays = Object.values(v).filter(Array.isArray);
    if (arrays.length === 1) return arrays[0] as unknown[];
  }
  return [];
}

// ─── MovementPhaseState ──────────────────────────────────────────────────

const PHASE_NAMES = [
  'unavailable',
  'dark',
  'stop-then-proceed',
  'stop-and-remain',
  'pre-movement',
  'permissive-movement-allowed',
  'protected-movement-allowed',
  'permissive-clearance',
  'protected-clearance',
  'caution-conflicting-traffic',
] as const;

/**
 * Color que se muestra para cada MovementPhaseState.
 * - 3 rojo fijo y 4 rojo+ámbar (aún no se puede pasar) → rojo.
 * - 5/6 verde. 7/8 ámbar.
 * - 0 sin dato, 1 apagado, 2 rojo intermitente y 9 ámbar intermitente → 'unknown':
 *   no tienen cuenta atrás con sentido y no se inventa nada.
 */
const PHASE_COLOR: SignalColor[] = ['unknown', 'unknown', 'unknown', 'red', 'red', 'green', 'green', 'amber', 'amber', 'unknown'];

export function phaseColor(eventState: unknown): SignalColor {
  let i: number = -1;
  if (typeof eventState === 'number') i = eventState;
  else if (typeof eventState === 'string') {
    const key = eventState.replace(/_/g, '-').replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
    i = PHASE_NAMES.indexOf(key as (typeof PHASE_NAMES)[number]);
  }
  return Number.isInteger(i) && i >= 0 && i < PHASE_COLOR.length ? PHASE_COLOR[i] : 'unknown';
}

// ─── Identificador de cruce ──────────────────────────────────────────────

/** IntersectionReferenceID → "región:id" (región 0 si no viene). */
export function intersectionKey(id: unknown): string | null {
  if (typeof id === 'number' && Number.isInteger(id)) return `0:${id}`;
  if (!isObj(id)) return null;
  const n = num(id.id);
  if (n === null) return null;
  return `${num(id.region) ?? 0}:${n}`;
}

// ─── SPaT ────────────────────────────────────────────────────────────────

function translateMovement(ms: Obj, ref: number): [number, GroupPhase] | null {
  const group = num(pick(ms, 'signalGroup', 'signal-group'));
  if (group === null) return null;
  // El primer MovementEvent es la fase actual; los siguientes son futuras (no se usan).
  const events = list(pick(ms, 'state-time-speed', 'stateTimeSpeed', 'stateTimeSpeedList'));
  const ev = events[0];
  if (!isObj(ev)) return [group, { state: 'unknown', minEndTime: null, maxEndTime: null, likelyEndTime: null }];
  const state = phaseColor(pick(ev, 'eventState', 'event-state'));
  const timing = pick(ev, 'timing');
  const t = isObj(timing) ? timing : {};
  return [
    group,
    {
      state,
      minEndTime: timeMarkToEpoch(pick(t, 'minEndTime', 'min-end-time'), ref),
      maxEndTime: timeMarkToEpoch(pick(t, 'maxEndTime', 'max-end-time'), ref),
      likelyEndTime: timeMarkToEpoch(pick(t, 'likelyTime', 'likely-time', 'likelyEndTime'), ref),
    },
  ];
}

/** SPAT → fases por cruce. `receivedAt` sirve de referencia si el mensaje no trae hora. */
export function translateSpat(spat: Obj, receivedAt: number): IntersectionPhases[] {
  const out: IntersectionPhases[] = [];
  const msgMoy = moyToEpoch(pick(spat, 'timeStamp', 'moy'), 0, receivedAt);
  for (const raw of list(pick(spat, 'intersections'))) {
    if (!isObj(raw)) continue;
    const key = intersectionKey(pick(raw, 'id'));
    if (!key) continue;
    const ts = moyToEpoch(pick(raw, 'moy'), pick(raw, 'timeStamp'), receivedAt) ?? msgMoy;
    const ref = ts ?? receivedAt;
    const groups = new Map<number, GroupPhase>();
    for (const m of list(pick(raw, 'states', 'movementStates'))) {
      if (!isObj(m)) continue;
      const r = translateMovement(m, ref);
      if (r) groups.set(r[0], r[1]);
    }
    if (groups.size) out.push({ key, timestamp: ts, groups });
  }
  return out;
}

// ─── MAP ─────────────────────────────────────────────────────────────────

interface Pt {
  x: number;
  y: number;
}

/** Desplazamiento de un nodo en cm (este, norte). Admite node-XY1…6 y node-LatLon. */
function nodeOffset(node: unknown, refLat: number, refLon: number): Pt | null {
  if (!isObj(node)) return null;
  const d = pick(node, 'delta');
  const delta = isObj(d) ? d : node;
  for (const k of ['node-XY1', 'node-XY2', 'node-XY3', 'node-XY4', 'node-XY5', 'node-XY6', 'nodeXY1', 'nodeXY2', 'nodeXY3', 'nodeXY4', 'nodeXY5', 'nodeXY6']) {
    const v = delta[k];
    if (isObj(v) && num(v.x) !== null && num(v.y) !== null) return { x: v.x as number, y: v.y as number };
  }
  const ll = pick(delta, 'node-LatLon', 'nodeLatLon');
  if (isObj(ll) && num(ll.lat) !== null && num(ll.lon) !== null) {
    // Posición absoluta (1/10 µgrado): se pasa a cm respecto al punto de referencia.
    const lat = (ll.lat as number) / 1e7;
    const lon = (ll.lon as number) / 1e7;
    const y = (lat - refLat) * 11_119_492.7;
    const x = (lon - refLon) * 11_119_492.7 * Math.cos((refLat * Math.PI) / 180);
    return { x, y, abs: true } as Pt & { abs: true };
  }
  if (num(delta.x) !== null && num(delta.y) !== null) return { x: delta.x as number, y: delta.y as number };
  return null;
}

/** Bit de un BIT STRING en JSON: "101…", objeto { nombre: true } o lista de nombres. */
export function bitSet(v: unknown, index: number, name: string): boolean {
  if (typeof v === 'string' && /^[01]+$/.test(v)) return v[index] === '1';
  if (Array.isArray(v)) return v.includes(name);
  if (isObj(v)) return v[name] === true;
  return false;
}

const bearing = (dx: number, dy: number) => normalizeHeading((Math.atan2(dx, dy) * 180) / Math.PI);

function angDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function meanHeading(hs: number[]): number {
  const s = hs.reduce((a, h) => a + Math.sin((h * Math.PI) / 180), 0);
  const c = hs.reduce((a, h) => a + Math.cos((h * Math.PI) / 180), 0);
  return Math.round(bearing(s, c));
}

interface IngressLane {
  heading: number;
  groups: number[];
  straight: number[];
}

function ingressLane(lane: Obj, refLat: number, refLon: number): IngressLane | null {
  const attrs = pick(lane, 'laneAttributes');
  if (isObj(attrs)) {
    const lt = pick(attrs, 'laneType');
    // Solo carriles de vehículos (pasos de peatones, bici, aceras… fuera).
    if (isObj(lt) && Object.keys(lt).length && !('vehicle' in lt)) return null;
    const dir = pick(attrs, 'directionalUse');
    if (dir !== undefined && !bitSet(dir, 0, 'ingressPath')) return null;
  }
  const groups: number[] = [];
  const straight: number[] = [];
  for (const c of list(pick(lane, 'connectsTo'))) {
    if (!isObj(c)) continue;
    const g = num(pick(c, 'signalGroup'));
    if (g === null) continue;
    groups.push(g);
    const cl = pick(c, 'connectingLane');
    const man = isObj(cl) ? pick(cl, 'maneuver') : undefined;
    if (man !== undefined && bitSet(man, 0, 'maneuverStraightAllowed')) straight.push(g);
  }
  if (!groups.length) return null;
  const nl = pick(lane, 'nodeList');
  const nodes = list(isObj(nl) ? pick(nl, 'nodes', 'computed') ?? nl : nl);
  const p0 = nodeOffset(nodes[0], refLat, refLon);
  if (!p0) return null;
  let heading: number;
  const p1 = nodeOffset(nodes[1], refLat, refLon);
  if (p1) {
    // Los nodos de un carril de entrada van de la línea de detención hacia fuera:
    // se circula de nodo 1 a nodo 0. Los desplazamientos XY son relativos al nodo anterior.
    const abs = (p1 as Pt & { abs?: boolean }).abs;
    const dx = abs ? p0.x - p1.x : -p1.x;
    const dy = abs ? p0.y - p1.y : -p1.y;
    if (dx === 0 && dy === 0) return null;
    heading = bearing(dx, dy);
  } else {
    // Un solo nodo: hacia el punto de referencia del cruce.
    if (p0.x === 0 && p0.y === 0) return null;
    heading = bearing(-p0.x, -p0.y);
  }
  return { heading, groups, straight };
}

/** IntersectionGeometry → topología (brazos de entrada agrupados por rumbo, ±30°). */
export function translateIntersectionGeometry(g: Obj): IntersectionTopology | null {
  const key = intersectionKey(pick(g, 'id'));
  const rp = pick(g, 'refPoint');
  if (!key || !isObj(rp)) return null;
  const latRaw = num(pick(rp, 'lat'));
  const lonRaw = num(pick(rp, 'long', 'lon'));
  if (latRaw === null || lonRaw === null) return null;
  const lat = latRaw / 1e7;
  const lon = lonRaw / 1e7;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const lanes = list(pick(g, 'laneSet'))
    .filter(isObj)
    .map((l) => ingressLane(l, lat, lon))
    .filter((l): l is IngressLane => l !== null);
  const clusters: IngressLane[][] = [];
  for (const l of lanes) {
    const c = clusters.find((cl) => angDiff(meanHeading(cl.map((x) => x.heading)), l.heading) <= 30);
    if (c) c.push(l);
    else clusters.push([l]);
  }
  const approaches: TopologyApproach[] = clusters.map((cl) => {
    const groups = [...new Set(cl.flatMap((l) => l.groups))];
    const straight = [...new Set(cl.flatMap((l) => l.straight))];
    const a: TopologyApproach = { heading: meanHeading(cl.map((l) => l.heading)), signalGroups: groups };
    // Solo si el recto tiene un único grupo en todo el brazo; si no, se comparan todos.
    if (straight.length === 1) a.straightGroup = straight[0];
    return a;
  });
  return approaches.length ? { key, lat, lon, approaches } : null;
}

export function translateMap(map: Obj): IntersectionTopology[] {
  return list(pick(map, 'intersections'))
    .filter(isObj)
    .map(translateIntersectionGeometry)
    .filter((t): t is IntersectionTopology => t !== null);
}

// ─── Detección del tipo de mensaje ───────────────────────────────────────

/** DSRCmsgID de J2735. */
const MSG_MAP = 18;
const MSG_SPAT = 19;

export type J2735Message = { kind: 'spat'; body: Obj } | { kind: 'map'; body: Obj };

/**
 * Localiza el SPAT o el MAP dentro de los envoltorios habituales:
 * MessageFrame { messageId, value }, SPATEM/MAPEM { header, spat|map }, o el cuerpo directo.
 */
export function unwrapJ2735(v: unknown): J2735Message | null {
  if (!isObj(v)) return null;
  const id = num(pick(v, 'messageId', 'messageID'));
  const value = pick(v, 'value');
  if (id !== null && isObj(value)) {
    if (id === MSG_SPAT) return { kind: 'spat', body: unwrapInner(value, 'spat') };
    if (id === MSG_MAP) return { kind: 'map', body: unwrapInner(value, 'map') };
    return null;
  }
  for (const k of ['spat', 'SPAT', 'spatem', 'SPATEM']) if (isObj(v[k])) return { kind: 'spat', body: unwrapInner(v[k] as Obj, 'spat') };
  for (const k of ['map', 'MAP', 'mapData', 'MapData', 'mapem', 'MAPEM']) if (isObj(v[k])) return { kind: 'map', body: unwrapInner(v[k] as Obj, 'map') };
  const inter = list(pick(v, 'intersections'));
  const first = inter.find(isObj);
  if (first && pick(first, 'states', 'movementStates') !== undefined) return { kind: 'spat', body: v };
  if (first && pick(first, 'laneSet', 'refPoint') !== undefined) return { kind: 'map', body: v };
  return null;
}

function unwrapInner(o: Obj, k: 'spat' | 'map'): Obj {
  const names = k === 'spat' ? ['spat', 'SPAT'] : ['map', 'MAP', 'mapData'];
  for (const n of names) if (isObj(o[n])) return o[n] as Obj;
  return o;
}
