import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';

export interface HttpOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  /** Certificado de cliente (.pfx/.p12) para TLS mutuo. */
  pfx?: Buffer;
  passphrase?: string;
}

export interface HttpResult {
  status: number;
  json: unknown;
}

const MAX_BYTES = 8 * 1024 * 1024;

/** Lee un certificado .pfx de disco (la ruta viene de una variable de entorno). */
export function readPfx(path: string): Buffer {
  return readFileSync(path);
}

/**
 * GET/POST con respuesta JSON. Sin dependencias: http/https de Node, con
 * certificado de cliente opcional. Nunca registra cabeceras (llevan tokens).
 */
export function httpJson(url: string, opts: HttpOptions = {}): Promise<HttpResult> {
  const u = new URL(url);
  const lib = u.protocol === 'https:' ? https : u.protocol === 'http:' ? http : null;
  if (!lib) return Promise.reject(new Error(`Protocolo no admitido: ${u.protocol}`));
  const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = { accept: 'application/json', ...opts.headers };
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new Promise((resolve, reject) => {
    const req = lib.request(
      u,
      {
        method: opts.method ?? 'GET',
        headers,
        timeout: opts.timeoutMs ?? 5000,
        ...(u.protocol === 'https:' && opts.pfx ? { pfx: opts.pfx, passphrase: opts.passphrase } : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > MAX_BYTES) {
            req.destroy(new Error('Respuesta demasiado grande'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: unknown = null;
          if (text.trim()) {
            try {
              json = JSON.parse(text);
            } catch {
              reject(new Error(`Respuesta no JSON (HTTP ${res.statusCode})`));
              return;
            }
          }
          resolve({ status: res.statusCode ?? 0, json });
        });
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('Tiempo de espera agotado')));
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}
