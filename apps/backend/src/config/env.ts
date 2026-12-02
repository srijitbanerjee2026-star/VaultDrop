import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';

// Resolve apps/backend root directory reliably in both tsx dev and compiled dist/
const BACKEND_ROOT = path.resolve(__dirname, '..', '..');
const MONOREPO_ROOT = path.resolve(BACKEND_ROOT, '..', '..');

// Load .env from apps/backend/.env first, then monorepo root .env (without overwriting existing env vars)
for (const envPath of [path.join(BACKEND_ROOT, '.env'), path.join(MONOREPO_ROOT, '.env')]) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  }
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const rawUploadDir = process.env.UPLOAD_DIR || './uploads';
const resolvedUploadDir = path.isAbsolute(rawUploadDir)
  ? rawUploadDir
  : path.resolve(BACKEND_ROOT, rawUploadDir);

export const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: parsePositiveInt(process.env.PORT, 4000),
  FRONTEND_URL: (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, ''),
  DATABASE_URL: process.env.DATABASE_URL || '',
  STORAGE_PROVIDER: (process.env.STORAGE_PROVIDER || 'local') as 'local' | 'supabase' | 's3',
  UPLOAD_DIR: resolvedUploadDir,
  MAX_FILE_SIZE_BYTES: parsePositiveInt(process.env.MAX_FILE_SIZE_BYTES, 100 * 1024 * 1024), // 100 MB
  MAX_FILES_PER_UPLOAD: parsePositiveInt(process.env.MAX_FILES_PER_UPLOAD, 10),
  BACKEND_ROOT,
} as const;
