/** CLI: `npm run db:migrate` — applies pending SQL migrations from apps/backend/drizzle. */
import { loadConfig, loadEnvFile } from '../config.js';
import { connectDatabase } from './client.js';

loadEnvFile();
const config = loadConfig();
const handle = await connectDatabase(config);
try {
  console.log(`[migrate] Applying migrations to ${handle.kind === 'postgres' ? 'PostgreSQL (DATABASE_URL)' : `PGlite at ${config.pgliteDir}`}...`);
  await handle.migrate();
  console.log('[migrate] Done.');
} catch (err) {
  console.error('[migrate] Failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await handle.close();
}
