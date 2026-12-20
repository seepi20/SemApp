import { buildApp } from './app';
import { loadConfig } from './config';

const cfg = loadConfig();
const { app } = await buildApp(cfg);
await app.listen({ port: cfg.port, host: cfg.host });
app.log.info(`SemApp API (${cfg.mode}) en :${cfg.port} — catálogo y estado: ${cfg.databaseUrl ? 'PostGIS' : 'memoria'} / ${cfg.redisUrl ? 'Redis' : 'memoria'}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void app.close().then(() => process.exit(0));
  });
}
