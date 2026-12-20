import { translateMap, translateSpat, unwrapJ2735 } from '../official/j2735';
import type { Translated } from '../official/base';
import { translateTopologyJson } from '../official/topologyJson';
import type { IntersectionTopology } from '../official/types';

/**
 * Traductor de DGT 3.0. TODO lo que depende del formato de la DGT está aquí.
 *
 * SUPUESTO (no publicado): la DGT no documenta en abierto el formato de los
 * mensajes de semáforos. Se supone SPaT/MAP de SAE J2735 (perfil ETSI C-ITS)
 * codificado en JSON, con o sin envoltorio (MessageFrame, SPATEM/MAPEM).
 * Si la DGT entrega otro formato (UPER binario, DATEX II, JSON propio), basta
 * con cambiar estas dos funciones; el resto del proveedor no cambia.
 */

/** Mensaje MQTT → fases y/o topología. Lanza si no se reconoce. */
export function translateDgtMessage(payload: unknown, receivedAt: number): Translated {
  const m = unwrapJ2735(payload);
  if (!m) throw new Error('mensaje DGT no reconocido');
  if (m.kind === 'spat') return { phases: translateSpat(m.body, receivedAt), topology: [] };
  return { phases: [], topology: translateMap(m.body) };
}

/** Respuesta REST de topología → cruces (MAP J2735 o formato simple). */
export function translateDgtTopology(json: unknown): IntersectionTopology[] {
  return translateTopologyJson(json, true);
}
