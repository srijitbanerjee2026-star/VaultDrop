import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { createApp } from '../app.js';
import type { AppConfig } from '../config.js';
import { connectPglite, type DatabaseHandle } from '../db/client.js';
import { files } from '../db/schema.js';
import type { RateLimits } from '../routes/files.js';
import { LocalStorage } from '../storage/localStorage.js';

export interface TestContext {
  app: ReturnType<typeof createApp>;
  handle: DatabaseHandle;
  storage: LocalStorage;
  config: AppConfig;
  dir: string;
  setFile(shareToken: string, values: Partial<typeof files.$inferInsert>): Promise<void>;
  getFile(shareToken: string): Promise<typeof files.$inferSelect>;
  close(): Promise<void>;
}

/** Real PostgreSQL engine (PGlite, in memory) with the real migrations applied, and a real temp upload dir. */
export async function createTestContext(opts: { limits?: Partial<RateLimits>; config?: Partial<AppConfig> } = {}): Promise<TestContext> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultdrop-test-'));
  const handle = await connectPglite();
  await handle.migrate();
  const storage = new LocalStorage(dir);
  await storage.init();

  const config: AppConfig = {
    nodeEnv: 'test',
    port: 0,
    pgliteDir: '',
    uploadDir: dir,
    maxFileSizeBytes: 1024 * 1024,
    maxDownloadsLimit: 100,
    blockedExtensions: new Set(['exe', 'bat']),
    downloadTicketSecret: 'test-secret-test-secret-test-secret-123',
    corsOrigins: [],
    trustProxy: false,
    cleanupCron: '*/5 * * * *',
    storage: { driver: 'local' },
    ...opts.config,
  };

  const app = createApp({
    config,
    db: handle.db,
    storage,
    limits: { uploadsPerHour: 1000, accessPerIpPer15m: 1000, downloadsPerIpPer15m: 1000, ...opts.limits },
  });

  return {
    app,
    handle,
    storage,
    config,
    dir,
    async setFile(shareToken, values) {
      await handle.db.update(files).set(values).where(eq(files.shareToken, shareToken));
    },
    async getFile(shareToken) {
      const [row] = await handle.db.select().from(files).where(eq(files.shareToken, shareToken));
      return row;
    },
    async close() {
      await handle.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export const tmpFileNames = (ctx: TestContext) => fs.readdirSync(ctx.storage.tmpDir);
export const storedKeys = (ctx: TestContext) => ctx.storage.listKeys();
