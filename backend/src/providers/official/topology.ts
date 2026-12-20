import { z } from 'zod';
import type { IntersectionTopology } from './types';

/**
 * Formato "simple" de topología: para ayuntamientos sin MAP J2735 (se escribe
 * a mano en el JSON de la ciudad o lo sirve su REST) y como alternativa si la
 * REST de DGT 3.0 no devuelve MAP.
 */
export const simpleApproachSchema = z
  .object({
    heading: z.number().min(0).max(360),
    signalGroups: z.array(z.number().int().nonnegative()).min(1),
    straightGroup: z.number().int().nonnegative().optional(),
  })
  .strict();

export const simpleIntersectionSchema = z
  .object({
    id: z.union([z.string().min(1), z.number().int()]),
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    approaches: z.array(simpleApproachSchema).min(1),
  })
  .strict();

export const simpleTopologySchema = z.object({ intersections: z.array(simpleIntersectionSchema) });

export type SimpleIntersection = z.infer<typeof simpleIntersectionSchema>;

/**
 * `j2735Keys`: con feeds J2735 la clave del cruce es "región:id"; un id
 * numérico se toma como región 0 ("0:1234"). Con el formato por campos, el id
 * se usa tal cual.
 */
export function fromSimple(list: readonly SimpleIntersection[], j2735Keys: boolean): IntersectionTopology[] {
  return list.map((i) => ({
    key: j2735Keys && typeof i.id === 'number' ? `0:${i.id}` : String(i.id),
    lat: i.lat,
    lon: i.lon,
    approaches: i.approaches.map((a) => ({
      heading: a.heading % 360,
      signalGroups: a.signalGroups,
      ...(a.straightGroup !== undefined ? { straightGroup: a.straightGroup } : {}),
    })),
  }));
}
