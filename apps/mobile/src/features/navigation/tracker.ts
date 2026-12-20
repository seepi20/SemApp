import { makeRouteLine, projectOnRoute, type LngLat, type RouteLine } from '../../lib/geo';
import { speakDistance, type Units } from '../../lib/units';
import type { Route, RouteStep } from '../routing/types';

export interface TrackerFix {
  coord: LngLat;
  /** Precisión en metros (null = desconocida). */
  accuracy: number | null;
  /** m/s (null = desconocida). */
  speed: number | null;
  /** ms */
  t: number;
}

export interface NavSnapshot {
  /** Metros recorridos sobre la ruta. */
  along: number;
  /** Distancia a la ruta en metros. */
  offset: number;
  /** Índice en route.steps de la próxima maniobra. */
  nextStep: number;
  /** Metros por la ruta hasta la próxima maniobra. */
  distanceToManeuver: number;
  /** Metros que quedan hasta el destino. */
  remaining: number;
  /** Segundos que quedan (proporcional a la estimación del proveedor). */
  remainingTime: number;
  /** Fuera de la ruta de forma sostenida: hay que recalcular. */
  offRoute: boolean;
  arrived: boolean;
  /** Frase para la voz en esta actualización (o null). */
  announce: string | null;
}

/** Margen para considerar "fuera de ruta": 40 m + la precisión del GPS (tope 100 m). */
export function offRouteThreshold(accuracy: number | null): number {
  return Math.min(100, 40 + Math.max(0, accuracy ?? 15));
}
/** Lecturas seguidas y tiempo mínimo fuera antes de recalcular. */
export const OFF_ROUTE_FIXES = 3;
export const OFF_ROUTE_MS = 4000;
export const ARRIVE_M = 25;

type Stage = 'far' | 'near' | 'now';

/** Distancias de aviso según la velocidad (m/s). */
export function announceDistances(speed: number | null): Record<Stage, number> {
  const v = Math.max(0, speed ?? 0);
  return {
    far: v > 70 / 3.6 ? 1000 : 400,
    near: Math.max(150, v * 12),
    now: Math.max(30, v * 3.5),
  };
}

export { speakDistance };

const lowerFirst = (s: string) => (s ? s[0].toLocaleLowerCase('es-ES') + s.slice(1) : s);

export function phraseFor(step: RouteStep, stage: Stage, distance: number, units: Units = 'metric'): string {
  if (step.type === 'arrive') {
    return stage === 'now' ? 'Has llegado a tu destino' : `El destino está a ${speakDistance(distance, units)}`;
  }
  const text = step.instruction || 'Continúa';
  return stage === 'now' ? text : `En ${speakDistance(distance, units)}, ${lowerFirst(text)}`;
}

/**
 * Sigue el avance por la ruta a partir de lecturas del GPS. Lógica pura (sin
 * React ni red) para poder probarla con trazas sintéticas.
 */
export class NavTracker {
  readonly line: RouteLine;
  private readonly stepAlong: number[];
  private segmentHint = 0;
  private offCount = 0;
  private offSince: number | null = null;
  private announced = new Map<number, Set<Stage>>();
  private arrivedOnce = false;

  constructor(
    readonly route: Route,
    private readonly units: Units = 'metric',
  ) {
    this.line = makeRouteLine(route.geometry);
    this.stepAlong = route.steps.map((s) => this.line.cum[Math.min(s.startIndex, this.line.cum.length - 1)]);
  }

  update(fix: TrackerFix): NavSnapshot {
    let pr = projectOnRoute(this.line, fix.coord, { hint: this.segmentHint });
    const threshold = offRouteThreshold(fix.accuracy);
    if (pr.offset > threshold) {
      // Quizá se ha vuelto a la ruta más adelante (atajo): búsqueda completa.
      const global = projectOnRoute(this.line, fix.coord);
      if (global.offset < pr.offset) pr = global;
    }
    this.segmentHint = pr.segment;

    // Fuera de ruta: varias lecturas seguidas y un mínimo de tiempo.
    let offRoute = false;
    if (pr.offset > threshold) {
      this.offCount++;
      if (this.offSince === null) this.offSince = fix.t;
      offRoute = this.offCount >= OFF_ROUTE_FIXES && fix.t - this.offSince >= OFF_ROUTE_MS;
    } else {
      this.offCount = 0;
      this.offSince = null;
    }

    const along = pr.along;
    const remaining = Math.max(0, this.line.length - along);
    const arrived = remaining <= ARRIVE_M && pr.offset <= threshold;

    let nextStep = this.route.steps.length - 1;
    for (let k = 1; k < this.route.steps.length; k++) {
      if (this.stepAlong[k] > along + 3) {
        nextStep = k;
        break;
      }
    }
    const distanceToManeuver = Math.max(0, (this.stepAlong[nextStep] ?? this.line.length) - along);

    let announce: string | null = null;
    if (arrived && !this.arrivedOnce) {
      this.arrivedOnce = true;
      announce = 'Has llegado a tu destino';
    } else if (!offRoute && !arrived && pr.offset <= threshold) {
      announce = this.pickAnnouncement(nextStep, distanceToManeuver, fix.speed);
    }

    const ratio = this.route.distance > 0 ? remaining / this.route.distance : 0;
    return {
      along,
      offset: pr.offset,
      nextStep,
      distanceToManeuver,
      remaining,
      remainingTime: this.route.duration * ratio,
      offRoute,
      arrived,
      announce,
    };
  }

  private pickAnnouncement(k: number, d: number, speed: number | null): string | null {
    const step = this.route.steps[k];
    if (!step) return null;
    const done = this.announced.get(k) ?? new Set<Stage>();
    this.announced.set(k, done);
    const dist = announceDistances(speed);
    // Longitud del tramo que lleva a esta maniobra: no se da el aviso lejano
    // si la maniobra anterior está casi encima.
    const legLength = this.stepAlong[k] - (this.stepAlong[k - 1] ?? 0);

    let stage: Stage | null = null;
    if (d <= dist.now) stage = 'now';
    else if (d <= dist.near) stage = 'near';
    else if (d <= dist.far && legLength > dist.near + 150) stage = 'far';
    if (!stage || done.has(stage)) return null;

    // Si se cruzan varios umbrales a la vez, solo se dice el más cercano.
    done.add(stage);
    if (stage === 'now') done.add('near').add('far');
    if (stage === 'near') done.add('far');
    // En la llegada, el "ya" lo da el aviso de llegada.
    if (step.type === 'arrive' && stage === 'now') return null;
    return phraseFor(step, stage, d, this.units);
  }
}
