import type { TraceUpload } from '@semapp/shared';

export interface UploaderDeps {
  fetch: (url: string, init: { method: string; headers: Record<string, string>; body: string; keepalive?: boolean }) => Promise<{ status: number }>;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (h: unknown) => void;
  now: () => number;
  /** Se consulta justo antes de cada envío: sin consentimiento no sale nada. */
  allowed: () => boolean;
}

const defaultDeps = (allowed: () => boolean): UploaderDeps => ({
  fetch: (url, init) => fetch(url, init),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
  allowed,
});

export const MAX_ATTEMPTS = 6;
/** Cola máxima en memoria (los trozos más viejos se descartan). */
export const MAX_QUEUE = 20;

/**
 * Cola de subida en segundo plano: nunca bloquea la navegación. Reintenta
 * con espera creciente (2 s … 2 min) si no hay red o el servidor falla; si el
 * servidor rechaza el trozo (4xx), lo descarta. La cola vive solo en memoria.
 */
export class CrowdUploader {
  private queue: { body: TraceUpload; attempts: number }[] = [];
  private busy = false;
  private timer: unknown = null;
  private readonly deps: UploaderDeps;

  constructor(
    private readonly url: () => string,
    deps: Partial<UploaderDeps> & { allowed: () => boolean },
  ) {
    this.deps = { ...defaultDeps(deps.allowed), ...deps };
  }

  get pending(): number {
    return this.queue.length;
  }

  enqueue(chunks: readonly TraceUpload[]): void {
    if (!chunks.length || !this.deps.allowed() || !this.url()) return;
    for (const body of chunks) this.queue.push({ body, attempts: 0 });
    while (this.queue.length > MAX_QUEUE) this.queue.shift();
    void this.pump();
  }

  /** Borra todo lo pendiente (consentimiento retirado). */
  clear(): void {
    this.queue = [];
    if (this.timer !== null) this.deps.clearTimeout(this.timer);
    this.timer = null;
  }

  private async pump(): Promise<void> {
    if (this.busy || this.timer !== null) return;
    this.busy = true;
    try {
      while (this.queue.length) {
        if (!this.deps.allowed() || !this.url()) {
          this.queue = [];
          return;
        }
        const item = this.queue[0];
        item.attempts++;
        let status = 0;
        try {
          const body = JSON.stringify({ ...item.body, sentAt: this.deps.now() });
          const res = await this.deps.fetch(`${this.url()}/crowd/traces`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body,
            // Para que un trozo enviado al cerrar la pestaña llegue igual (web).
            keepalive: body.length < 60_000,
          });
          status = res.status;
        } catch {
          status = 0; // sin red
        }
        if (status >= 200 && status < 300) {
          this.queue.shift();
          continue;
        }
        const retry = status === 0 || status === 429 || status >= 500;
        if (!retry || item.attempts >= MAX_ATTEMPTS) {
          this.queue.shift();
          continue;
        }
        const wait = Math.min(120_000, 2000 * 2 ** (item.attempts - 1));
        this.timer = this.deps.setTimeout(() => {
          this.timer = null;
          void this.pump();
        }, wait);
        return;
      }
    } finally {
      this.busy = false;
    }
  }
}
