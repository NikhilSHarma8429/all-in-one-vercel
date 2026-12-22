import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { cleanUp, openDb } from './db.ts';

const config = loadConfig();
const db = await openDb(config);
const app = await buildApp(config, db);
await app.listen({ host: config.host, port: config.port });
console.log(`API ready on http://${config.host}:${config.port}${config.base}`);

const tidy = () => cleanUp(db).catch((err) => console.error('Cleanup failed:', err));
void tidy();
setInterval(tidy, 6 * 3600_000).unref();

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    await app.close();
    await db.close();
    process.exit(0);
  });
}
