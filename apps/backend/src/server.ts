import { createApp } from './app.js';
import { loadConfig, loadEnvFile } from './config.js';
import { connectDatabase } from './db/client.js';
import { CleanupService } from './security/cleanup.js';
import { initCleanupCron } from './security/cron.js';
import { LocalStorage } from './storage/localStorage.js';
import { SupabaseStorage } from './storage/supabaseStorage.js';
import type { FileStorage } from './storage/types.js';

loadEnvFile();
const config = loadConfig();

const handle = await connectDatabase(config);
if (handle.kind === 'pglite') {
  // The embedded dev database is always migrated automatically.
  console.log(`[db] Using embedded PGlite at ${config.pgliteDir} (set DATABASE_URL to use Supabase/PostgreSQL)`);
  await handle.migrate();
} else if (process.env.DB_AUTO_MIGRATE === 'true') {
  await handle.migrate();
}

const storage: FileStorage =
  config.storage.driver === 'supabase'
    ? new SupabaseStorage({
        url: config.storage.url,
        serviceKey: config.storage.serviceKey,
        bucket: config.storage.bucket,
        tmpRoot: config.uploadDir,
        fileSizeLimitBytes: config.maxFileSizeBytes,
      })
    : new LocalStorage(config.uploadDir);
await storage.init();
console.log(`[storage] Files are stored in ${storage.description}`);

const cleanup = new CleanupService(handle.db, storage);
const task = initCleanupCron(cleanup, config.cleanupCron);
// One pass at boot catches anything that expired while the server was down.
cleanup.run().catch((err) => console.error('[cleanup] Initial run failed:', err.message));

const app = createApp({
  config,
  db: handle.db,
  storage,
  onRevoked: () => void cleanup.run().catch(() => undefined),
});

const server = app.listen(config.port, () => {
  console.log(`[VaultDrop] API listening on http://localhost:${config.port}`);
  if (config.staticDir) console.log(`[VaultDrop] Serving frontend from ${config.staticDir}`);
});
// Large uploads on slow links must not be cut off by Node's default request timeout.
server.requestTimeout = 0;
server.headersTimeout = 60_000;

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[VaultDrop] ${signal} received, shutting down...`);
  task.stop();
  server.close();
  setTimeout(() => process.exit(0), 10_000).unref();
  await handle.close().catch(() => undefined);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
