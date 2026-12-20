// Servidor Node 22 sin dependencias (Docker / Coolify / cualquier VPS).
// Variables: ORS_API_KEY (secreto), ALLOWED_ORIGINS, PORT y opcionales
// MAX_KM, PER_MINUTE, PER_DAY, TRUST_PROXY=1 (detrás de Traefik/Nginx).
import { createServer } from 'node:http';
import { configFromEnv, createHandler } from './handler.mjs';

const handle = createHandler(configFromEnv(process.env));
const port = Number(process.env.PORT) || 8787;
const trustProxy = process.env.TRUST_PROXY === '1';

createServer(async (req, res) => {
  try {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 4096) break; // el handler rechaza > 2 KB
      chunks.push(c);
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const method = req.method ?? 'GET';
    const request = new Request(`http://localhost${req.url ?? '/'}`, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ? undefined : Buffer.concat(chunks),
    });
    const fwd = trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '';
    const response = await handle(request, fwd || req.socket.remoteAddress || 'unknown');
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end('{"error":"internal"}');
  }
}).listen(port, () => {
  console.log(`SemApp ORS proxy escuchando en :${port}`);
});
