import app from './app.js';
import { env } from './config/env.js';
import { checkDatabaseConnection, closeDbConnection } from './db/index.js';
import { defaultStorageService } from './services/storage.service.js';

async function startServer(): Promise<void> {
  // Ensure local uploads directory exists on startup
  await defaultStorageService.ensureReady();

  const dbConnected = await checkDatabaseConnection();
  if (!dbConnected) {
    console.warn(
      '[VaultDrop API] Warning: DATABASE_URL is not configured or Supabase PostgreSQL is unreachable. Upload persistence requires a live database.'
    );
  } else {
    console.log('[VaultDrop API] Connected to Supabase PostgreSQL');
  }

  const server = app.listen(env.PORT, () => {
    console.log(`[VaultDrop API] Server running on http://localhost:${env.PORT}`);
    console.log(`[VaultDrop API] Health check at http://localhost:${env.PORT}/api/health`);
  });

  const shutdown = async () => {
    console.log('[VaultDrop API] Shutting down gracefully...');
    server.close(async () => {
      await closeDbConnection();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

void startServer();
