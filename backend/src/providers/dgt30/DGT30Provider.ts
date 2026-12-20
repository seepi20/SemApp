import { OfficialProviderBase, type Translated } from '../official/base';
import { readPfx } from '../official/http';
import { MqttTransport, type Transport } from '../official/transports';
import type { Dgt30Config } from './config';
import { Dgt30RestClient } from './rest';
import { translateDgtMessage, translateDgtTopology } from './translator';

/**
 * Fuente oficial DGT 3.0 (plataforma de vehículo conectado):
 * - MQTT: fases en tiempo real (SPaT) y, si la plataforma los publica, MAP.
 * - REST: topología de los cruces, que se refresca cada `refreshMs`.
 *
 * Sin credenciales no se crea (ver `dgt30ConfigFromEnv`): el resto de fuentes
 * sigue igual y /health dice por qué está desactivado.
 */
export class DGT30Provider extends OfficialProviderBase {
  private readonly rest: Dgt30RestClient | null;
  private topologyTimer: NodeJS.Timeout | null = null;
  private topologyError: string | null = null;

  constructor(
    private readonly cfg: Dgt30Config,
    now: () => number = Date.now,
    transport?: Transport,
  ) {
    super(
      'dgt30',
      'dgt30',
      transport ??
        new MqttTransport({
          url: cfg.mqttUrl,
          username: cfg.username,
          password: cfg.password,
          clientId: cfg.clientId,
          topics: [...cfg.spatTopics, ...cfg.mapTopics],
          // Sesión persistente, como el consumidor de ejemplo de la plataforma.
          clean: cfg.clientId === undefined,
          reconnectMs: cfg.reconnectMs,
        }),
      now,
    );
    this.rest = cfg.rest
      ? new Dgt30RestClient({
          baseUrl: cfg.rest.baseUrl,
          pfx: cfg.rest.certPath ? readPfx(cfg.rest.certPath) : undefined,
          passphrase: cfg.rest.certPassphrase,
          now,
        })
      : null;
  }

  protected translate(payload: unknown, _topic: string | null, receivedAt: number): Translated {
    return translateDgtMessage(payload, receivedAt);
  }

  /** Descarga la topología completa. Si falla, se queda la anterior. */
  async refreshTopology(): Promise<void> {
    if (!this.rest || !this.cfg.rest) return;
    try {
      const list = translateDgtTopology(await this.rest.getJson(this.cfg.rest.topologyPath));
      if (!list.length) throw new Error('topología vacía o en formato no reconocido');
      this.store.replaceTopology(list);
      this.topologyError = null;
    } catch (e) {
      this.topologyError = (e as Error).message;
    }
  }

  override async start(): Promise<void> {
    await this.refreshTopology();
    if (this.rest && this.cfg.rest) {
      this.topologyTimer = setInterval(() => void this.refreshTopology(), this.cfg.rest.refreshMs);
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
