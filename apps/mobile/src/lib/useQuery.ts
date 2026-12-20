import { useEffect, useRef, useState } from 'react';

/**
 * Consulta asíncrona mínima con caché en memoria (Fase 8).
 * Sustituye a @tanstack/react-query, que pesaba ~82 KB (≈23 KB gzip) en el
 * trozo común de todas las pantallas para solo tres consultas. Hace lo que
 * se usaba: clave, `enabled`, caché con `staleTime`, reintentos, cancelar la
 * petición vieja al cambiar la clave y `refetch`.
 */
export interface QueryOptions<T> {
  /** Identifica la consulta; si cambia, se cancela la anterior. */
  key: readonly unknown[];
  enabled?: boolean;
  /** Ms que vale un resultado guardado (0 = siempre se vuelve a pedir). */
  staleTime?: number;
  /** Reintentos tras un error (0 = ninguno). */
  retry?: number;
  queryFn: (signal: AbortSignal) => Promise<T>;
}

export interface QueryResult<T> {
  data: T | undefined;
  error: unknown;
  isError: boolean;
  /** Aún no hay ni dato ni error. */
  isPending: boolean;
  /** Hay una petición en curso. */
  isFetching: boolean;
  refetch: () => void;
}

const cache = new Map<string, { data: unknown; at: number }>();
const MAX_CACHE = 100;

/** Solo para tests. */
export function clearQueryCache(): void {
  cache.clear();
}

function remember(key: string, data: unknown): void {
  cache.delete(key);
  cache.set(key, { data, at: Date.now() });
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value as string);
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    });
  });

interface State<T> {
  key: string;
  data?: T;
  error?: unknown;
  fetching: boolean;
}

export function useQuery<T>(opts: QueryOptions<T>): QueryResult<T> {
  const key = JSON.stringify(opts.key);
  const enabled = opts.enabled !== false;
  const [state, setState] = useState<State<T>>({ key: '', fetching: false });
  const [nonce, setNonce] = useState(0);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  useEffect(() => {
    if (!enabled) return;
    const { staleTime = 0, retry = 0 } = optsRef.current;
    const hit = cache.get(key) as { data: T; at: number } | undefined;
    if (hit && nonce === 0 && Date.now() - hit.at < staleTime) {
      setState({ key, data: hit.data, fetching: false });
      return;
    }
    const ctl = new AbortController();
    setState((s) => ({ key, data: s.key === key ? s.data : hit?.data, fetching: true }));
    (async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          const data = await optsRef.current.queryFn(ctl.signal);
          if (ctl.signal.aborted) return;
          remember(key, data);
          setState({ key, data, fetching: false });
          return;
        } catch (error) {
          if (ctl.signal.aborted) return;
          if (attempt < retry) {
            await wait(1000 * 2 ** attempt, ctl.signal);
            if (ctl.signal.aborted) return;
            continue;
          }
          setState((s) => ({ key, data: s.key === key ? s.data : undefined, error, fetching: false }));
          return;
        }
      }
    })();
    return () => ctl.abort();
  }, [key, enabled, nonce]);

  // Mientras el efecto no ha corrido para la clave nueva, se responde con la caché.
  const s: State<T> =
    state.key === key
      ? state
      : { key, data: (cache.get(key)?.data as T | undefined) ?? undefined, fetching: enabled };
  return {
    data: s.data,
    error: s.error,
    isError: s.error !== undefined,
    isPending: s.data === undefined && s.error === undefined,
    isFetching: s.fetching,
    refetch: () => setNonce((n) => n + 1),
  };
}
