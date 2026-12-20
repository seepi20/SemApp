import type { AppMode } from '../../config';

/**
 * Configuración de DGT 3.0. Todo sale de variables de entorno: credenciales,
 * temas y URLs. Nada de esto vive en el código.
 */
export interface Dgt30Config {
  mqttUrl: string;
  username: string;
  password: string;
  clientId: string | undefined;
  spatTopics: string[];
  mapTopics: string[];
  /** REST de topología (opcional si la topología llega por MQTT). */
  rest: {
    baseUrl: string;
    topologyPath: string;
    certPath: string | undefined;
    certPassphrase: string | undefined;
    refreshMs: number;
  } | null;
  reconnectMs: number;
}

export type Dgt30EnvResult = { ok: true; config: Dgt30Config } | { ok: false; reason: string };

const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const posInt = (v: string | undefined, def: number, min: number, max: number) => {
  const n = Number(v);
  return v && Number.isInteger(n) && n >= min && n <= max ? n : def;
};

export function dgt30ConfigFromEnv(env: NodeJS.ProcessEnv, mode: AppMode): Dgt30EnvResult {
  const g = (k: string) => {
    const v = env[k];
    return v && v.trim() ? v.trim() : undefined;
  };
  const required = ['DGT30_MQTT_URL', 'DGT30_MQTT_USERNAME', 'DGT30_MQTT_PASSWORD', 'DGT30_SPAT_TOPICS'];
  const missing = required.filter((k) => !g(k));
  if (missing.length === required.length) return { ok: false, reason: 'sin credenciales (DGT30_MQTT_URL, DGT30_MQTT_USERNAME, DGT30_MQTT_PASSWORD, DGT30_SPAT_TOPICS)' };
  if (missing.length) return { ok: false, reason: `faltan variables: ${missing.join(', ')}` };

  const mqttUrl = g('DGT30_MQTT_URL')!;
  let proto: string;
  try {
    proto = new URL(mqttUrl).protocol;
  } catch {
    return { ok: false, reason: 'DGT30_MQTT_URL no es una URL válida' };
  }
  if (!['mqtt:', 'mqtts:', 'ssl:', 'tls:', 'ws:', 'wss:'].includes(proto)) return { ok: false, reason: 'DGT30_MQTT_URL debe ser mqtt(s):// o ws(s)://' };
  if (mode === 'production' && !['mqtts:', 'ssl:', 'tls:', 'wss:'].includes(proto)) return { ok: false, reason: 'en producción DGT30_MQTT_URL debe ir cifrada (mqtts://)' };

  let rest: Dgt30Config['rest'] = null;
  const baseUrl = g('DGT30_REST_URL');
  if (baseUrl) {
    const topologyPath = g('DGT30_TOPOLOGY_PATH');
    if (!topologyPath) return { ok: false, reason: 'falta DGT30_TOPOLOGY_PATH (ruta REST de la topología)' };
    let restProto: string;
    try {
      restProto = new URL(baseUrl).protocol;
    } catch {
      return { ok: false, reason: 'DGT30_REST_URL no es una URL válida' };
    }
    const certPath = g('DGT30_CERT_PATH');
    if (mode === 'production' && restProto !== 'https:') return { ok: false, reason: 'en producción DGT30_REST_URL debe ser https://' };
    if (restProto === 'https:' && !certPath) return { ok: false, reason: 'falta DGT30_CERT_PATH (certificado de cliente .pfx de DGT 3.0)' };
    rest = {
      baseUrl: baseUrl.replace(/\/+$/, ''),
      topologyPath: topologyPath.startsWith('/') ? topologyPath : `/${topologyPath}`,
      certPath,
      certPassphrase: g('DGT30_CERT_PASSPHRASE'),
      refreshMs: posInt(g('DGT30_TOPOLOGY_REFRESH_MIN'), 60, 1, 24 * 60) * 60_000,
    };
  }
  const mapTopics = list(g('DGT30_MAP_TOPICS'));
  if (!rest && !mapTopics.length) return { ok: false, reason: 'sin topología: fija DGT30_REST_URL + DGT30_TOPOLOGY_PATH o DGT30_MAP_TOPICS' };

  return {
    ok: true,
    config: {
      mqttUrl,
      username: g('DGT30_MQTT_USERNAME')!,
      password: g('DGT30_MQTT_PASSWORD')!,
      clientId: g('DGT30_MQTT_CLIENT_ID'),
      spatTopics: list(g('DGT30_SPAT_TOPICS')),
      mapTopics,
      rest,
      reconnectMs: posInt(g('DGT30_RECONNECT_MS'), 5000, 100, 120_000),
    },
  };
}
