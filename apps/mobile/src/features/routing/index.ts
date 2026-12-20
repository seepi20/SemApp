import { env } from '../../config/env';
import { DemoRoutingProvider } from './demo';
import { OrsRoutingProvider } from './ors';
import { RoutingError, type Route, type RouteRequest, type RoutingProvider } from './types';
import { ValhallaRoutingProvider } from './valhalla';

export * from './types';
export { OrsRoutingProvider, parseOrsGeoJson } from './ors';
export { DemoRoutingProvider, buildDemoRoute } from './demo';
export { ValhallaRoutingProvider, parseValhalla, decodePolyline6, valhallaRequest } from './valhalla';

/**
 * ¿Merece la pena probar el siguiente proveedor? Sí si el servidor no
 * responde (red, 5xx, 429…). No si ha contestado "no hay ruta" (400/404):
 * otro proveedor diría lo mismo y una línea recta engañaría.
 */
function shouldFallBack(e: unknown): boolean {
  if (!(e instanceof RoutingError)) return true;
  return e.status !== 400 && e.status !== 404;
}

/**
 * Prueba los proveedores en orden. El de demostración (último) solo se usa
 * si ninguno real responde; la ruta sale con provider 'demo'/'grabada' y la
 * vista previa avisa de que no sigue calles.
 */
export class FallbackRoutingProvider implements RoutingProvider {
  readonly id: string;
  readonly demo: boolean;

  constructor(private readonly providers: RoutingProvider[]) {
    if (providers.length === 0) throw new Error('FallbackRoutingProvider sin proveedores');
    this.id = providers.map((p) => p.id).join('+');
    this.demo = providers.every((p) => p.demo);
  }

  async route(req: RouteRequest, signal?: AbortSignal): Promise<Route> {
    let lastError: unknown = null;
    for (const p of this.providers) {
      try {
        return await p.route(req, signal);
      } catch (e) {
        if ((e as Error)?.name === 'AbortError' || signal?.aborted) throw e;
        if (!shouldFallBack(e)) throw e;
        lastError = e;
      }
    }
    throw lastError;
  }
}

/** true si la ruta es inventada o grabada (no la ha calculado un servicio real). */
export const isDemoRoute = (r: Pick<Route, 'provider'>): boolean =>
  r.provider === 'demo' || r.provider === 'grabada';

let provider: RoutingProvider | null = null;

/**
 * Proveedor activo, por orden: OpenRouteService vía proxy (si está
 * EXPO_PUBLIC_ROUTING_PROXY_URL), Valhalla de FOSSGIS (sin clave; se apaga con
 * EXPO_PUBLIC_VALHALLA_URL=off) y, si ninguno responde, rutas de demostración.
 */
export function getRoutingProvider(): RoutingProvider {
  if (!provider) {
    const list: RoutingProvider[] = [];
    if (env.routingProxyUrl) list.push(new OrsRoutingProvider(env.routingProxyUrl));
    if (env.valhallaUrl) list.push(new ValhallaRoutingProvider(env.valhallaUrl));
    list.push(new DemoRoutingProvider());
    provider = list.length === 1 ? list[0] : new FallbackRoutingProvider(list);
  }
  return provider;
}
