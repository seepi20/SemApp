import { OfficialProviderBase, type Translated } from '../official/base';
import { httpJson } from '../official/http';
import { translateSpat, translateMap, unwrapJ2735 } from '../official/j2735';
import { fromSimple } from '../official/topology';
import { translateTopologyJson } from '../official/topologyJson';
import { MqttTransport, RestPollTransport, WsTransport, type Transport } from '../official/transports';
import { translateFields } from './fieldMapper';
import type { CityAuth, CityConfig } from './schema';

/** Ciudad con los secretos ya leídos del entorno (solo en memoria). */
export interface ResolvedCity {
  city: CityConfig;
  feedUrl: string;
  topologyUrl: string | null;
  headers: Record<string, string>;
  mqttAuth: { username?: string; password?: string; clientId?: string };
}

export type ResolveResult = { ok: true; value: ResolvedCity } | { ok: false; reason: string };

/**
 * Lee del entorno las URLs privadas y las credenciales que nombra el JSON.
 * Si falta alguna variable, la ciudad queda desactivada (no rompe nada).
 */
export function resolveCity(city: CityConfig, env: NodeJS.ProcessEnv): ResolveResult {
  const missing: string[] = [];
  const get = (name: string): string => {
    const v = env[name]?.trim();
    if (!v) missing.push(name);
    return v ?? '';
  };
  const urlOf = (o: { url?: string; urlEnv?: string }) => o.url ?? get(o.urlEnv!);
  const feedUrl = urlOf(city.transport);
  const topologyUrl = city.topology.source === 'rest' ? urlOf(city.topology) : null;
  const headers: Record<string, string> = {};
  const mqttAuth: ResolvedCity['mqttAuth'] = {};
  const auth: CityAuth = city.auth;
  if (city.transport.type === 'mqtt' && (auth.type === 'bearer' || auth.type === 'header')) {
    return { ok: false, reason: 'MQTT solo admite auth "basic" (usuario/contraseña) o "none"' };
  }
  if (auth.type === 'bearer') headers.authorization = `Bearer ${get(auth.tokenEnv)}`;
  else if (auth.type === 'header') headers[auth.header.toLowerCase()] = get(auth.valueEnv);
  else if (auth.type === 'basic') {
    const user = get(auth.userEnv);
    const pass = get(auth.passwordEnv);
    if (city.transport.type === 'mqtt') Object.assign(mqttAuth, { username: user, password: pass });
    else headers.authorization = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
  }
  if (city.transport.type === 'mqtt' && city.transport.clientIdEnv) mqttAuth.clientId = get(city.transport.clientIdEnv);
  if (missing.length) return { ok: false, reason: `faltan variables de entorno: ${[...new Set(missing)].join(', ')}` };
  for (const [k, u] of [['transport', feedUrl], ['topology', topologyUrl]] as const) {
    if (u === null) continue;
    try {
      new URL(u);
    } catch {
      return { ok: false, reason: `URL no válida en ${k}` };
    }
  }
  return { ok: true, value: { city, feedUrl, topologyUrl, headers, mqttAuth } };
}

function transportFor(r: ResolvedCity): Transport {
  const t = r.city.transport;
  const headers = () => r.headers;
  switch (t.type) {
    case 'rest':
      return new RestPollTransport({ url: r.feedUrl, headers, pollMs: t.pollMs, timeoutMs: t.timeoutMs });
    case 'mqtt':
      return new MqttTransport({ url: r.feedUrl, topics: t.topics, reconnectMs: t.reconnectMs, ...r.mqttAuth });
    case 'websocket':
      return new WsTransport({ url: r.feedUrl, headers, subscribeMessage: t.subscribeMessage, reconnectMs: t.reconnectMs });
  }
}

/**
 * Fuente oficial de un ayuntamiento con convenio. Adaptador genérico: el
 * transporte (REST / MQTT / WebSocket), el formato (J2735 o campos propios) y
 * la topología salen del JSON de la ciudad.
 */
export class MunicipalProvider extends OfficialProviderBase {
  private topologyTimer: NodeJS.Timeout | null = null;
  private topologyError: string | null = null;
  readonly city: CityConfig;

  constructor(
    private readonly resolved: ResolvedCity,
    now: () => number = Date.now,
    transport?: Transport,
  ) {
    super(`municipal:${resolved.city.id}`, 'municipal', transport ?? transportFor(resolved), now);
    this.city = resolved.city;
    if (this.city.topology.source === 'inline') {
      this.store.replaceTopology(fromSimple(this.city.topology.intersections, this.city.format.type === 'j2735'));
    }
  }

  protected translate(payload: unknown, _topic: string | null, receivedAt: number): Translated {
    const f = this.city.format;
    if (f.type === 'fields') return { phases: translateFields(payload, f, receivedAt), topology: [] };
    const m = unwrapJ2735(payload);
    if (!m) throw new Error('mensaje J2735 no reconocido');
    if (m.kind === 'spat') return { phases: translateSpat(m.body, receivedAt), topology: [] };
    // MAP por el canal en tiempo real: solo se usa si la topología viene del feed.
    return { phases: [], topology: this.city.topology.source === 'feed' ? translateMap(m.body) : [] };
  }

  async refreshTopology(): Promise<void> {
    const url = this.resolved.topologyUrl;
    if (!url) return;
    try {
      const r = await httpJson(url, { headers: this.resolved.headers, timeoutMs: 10_000 });
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      const list = translateTopologyJson(r.json, this.city.format.type === 'j2735');
      if (!list.length) throw new Error('topología vacía o en formato no reconocido');
      this.store.replaceTopology(list);
      this.topologyError = null;
    } catch (e) {
      this.topologyError = (e as Error).message;
    }
  }

  override async start(): Promise<void> {
    if (this.city.topology.source === 'rest') {
      await this.refreshTopology();
      this.topologyTimer = setInterval(() => void this.refreshTopology(), this.city.topology.refreshMin * 60_000);
      this.topologyTimer.unref();
    }
    await super.start();
  }

  override async stop(): Promise<void> {
    if (this.topologyTimer) clearInterval(this.topologyTimer);
    this.topologyTimer = null;
    await super.stop();
  }

  override status() {
    const s = super.status();
    if (!s.reason && this.topologyError) s.reason = `topología: ${this.topologyError}`;
    return s;
  }
}
