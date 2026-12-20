import { env } from '../../config/env';
import { DemoRoutingProvider } from './demo';
import { OrsRoutingProvider } from './ors';
import type { RoutingProvider } from './types';

export * from './types';
export { OrsRoutingProvider, parseOrsGeoJson } from './ors';
export { DemoRoutingProvider, buildDemoRoute } from './demo';

let provider: RoutingProvider | null = null;

/**
 * Proveedor activo: OpenRouteService (vía proxy) si está configurado
 * EXPO_PUBLIC_ROUTING_PROXY_URL; si no, rutas de demostración.
 */
export function getRoutingProvider(): RoutingProvider {
  if (!provider) {
    provider = env.routingProxyUrl
      ? new OrsRoutingProvider(env.routingProxyUrl)
      : new DemoRoutingProvider();
  }
  return provider;
}
