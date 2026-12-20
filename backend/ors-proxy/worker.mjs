// Cloudflare Worker. Variables: ORS_API_KEY (secreto), ALLOWED_ORIGINS, y
// opcionales MAX_KM, PER_MINUTE, PER_DAY. Ver README.md.
import { configFromEnv, createHandler } from './handler.mjs';

let handler = null;

export default {
  async fetch(request, env) {
    handler ??= createHandler(configFromEnv(env));
    return handler(request, request.headers.get('CF-Connecting-IP') ?? 'unknown');
  },
};
