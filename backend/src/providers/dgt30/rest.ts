import { httpJson, type HttpOptions } from '../official/http';

/**
 * Cliente REST de DGT 3.0 (según su wiki pública para desarrolladores):
 * - TLS mutuo con un certificado X509 de cliente que emite la plataforma (.pfx).
 * - `GET {base}/v1/token` devuelve { issuedAt, expiration, token: "Bearer …" }.
 * - El token va en la cabecera Authorization. Si caduca, la API responde
 *   HTTP 400 con code 6: se pide otro y se repite la petición una vez.
 *
 * SUPUESTO: el método del token (GET) y el formato de `expiration` no están
 * del todo claros en lo publicado; se aceptan epoch s/ms e ISO 8601.
 */
export const TOKEN_PATH = '/v1/token';
/** Se renueva un poco antes de que caduque. */
const RENEW_BEFORE_MS = 60_000;
/** Si la respuesta no dice cuándo caduca, se renueva cada 10 min. */
const DEFAULT_TTL_MS = 10 * 60_000;
export const EXPIRED_TOKEN_CODE = 6;

export interface Dgt30RestOptions {
  baseUrl: string;
  pfx?: Buffer;
  passphrase?: string;
  now: () => number;
  timeoutMs?: number;
}

function parseExpiration(v: unknown, now: number): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v > 1e12 ? v : v * 1000;
  if (typeof v === 'string') {
    const n = Number(v);
    if (v.trim() && Number.isFinite(n)) return n > 1e12 ? n : n * 1000;
    const t = Date.parse(v);
    if (Number.isFinite(t)) return t;
  }
  return now + DEFAULT_TTL_MS;
}

function isExpiredTokenError(status: number, json: unknown): boolean {
  if (status === 401) return true;
  if (status !== 400 || typeof json !== 'object' || json === null) return false;
  const code = (json as Record<string, unknown>).code;
  return code === EXPIRED_TOKEN_CODE || code === String(EXPIRED_TOKEN_CODE);
}

export class Dgt30RestClient {
  private token: { header: string; expiresAt: number } | null = null;

  constructor(private readonly o: Dgt30RestOptions) {}

  private base(): HttpOptions {
    return { pfx: this.o.pfx, passphrase: this.o.passphrase, timeoutMs: this.o.timeoutMs ?? 10_000 };
  }

  private async authHeader(force = false): Promise<string> {
    const now = this.o.now();
    if (!force && this.token && this.token.expiresAt - RENEW_BEFORE_MS > now) return this.token.header;
    const r = await httpJson(this.o.baseUrl + TOKEN_PATH, this.base());
    const body = r.json as Record<string, unknown> | null;
    const raw = body && typeof body.token === 'string' ? body.token.trim() : '';
    if (r.status !== 200 || !raw) throw new Error(`token DGT 3.0 rechazado (HTTP ${r.status})`);
    const header = /^bearer\s/i.test(raw) ? raw : `Bearer ${raw}`;
    this.token = { header, expiresAt: parseExpiration(body!.expiration, now) };
    return header;
  }

  /** GET con token; si el token ha caducado, lo renueva y repite una vez. */
  async getJson(path: string): Promise<unknown> {
    const url = this.o.baseUrl + path;
    let r = await httpJson(url, { ...this.base(), headers: { authorization: await this.authHeader() } });
    if (isExpiredTokenError(r.status, r.json)) {
      r = await httpJson(url, { ...this.base(), headers: { authorization: await this.authHeader(true) } });
    }
    if (r.status !== 200) throw new Error(`REST DGT 3.0: HTTP ${r.status}`);
    return r.json;
  }
}
