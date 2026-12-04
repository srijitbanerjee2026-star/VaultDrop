import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** Allowed expiry presets, in seconds. The API only accepts these keys. */
export const EXPIRY_PRESETS = {
  '10m': 10 * 60,
  '1h': 60 * 60,
  '24h': 24 * 60 * 60,
  '7d': 7 * 24 * 60 * 60,
} as const;
export type ExpiryPreset = keyof typeof EXPIRY_PRESETS;

/** Extensions refused by default: executables and scripts that a recipient could run by double-clicking. */
const DEFAULT_BLOCKED_EXTENSIONS =
  'exe,msi,bat,cmd,com,scr,pif,cpl,vbs,vbe,js,jse,wsf,wsh,ps1,psm1,hta,jar,lnk,reg,dll,sys,apk,app,sh';

const csv = (value: string) =>
  value
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/^\./, ''))
    .filter(Boolean);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().trim().optional().transform((v) => (v ? v : undefined)),
  PGLITE_DIR: z.string().default('./.data/pglite'),
  UPLOAD_DIR: z.string().default('./uploads'),
  MAX_FILE_SIZE_BYTES: z.coerce.number().int().positive().default(100 * 1024 * 1024),
  MAX_DOWNLOADS_LIMIT: z.coerce.number().int().min(1).max(10_000).default(100),
  BLOCKED_EXTENSIONS: z.string().default(DEFAULT_BLOCKED_EXTENSIONS),
  DOWNLOAD_TICKET_SECRET: z.string().optional(),
  CORS_ORIGIN: z.string().optional(),
  TRUST_PROXY: z.string().optional(),
  CLEANUP_CRON: z.string().default('*/5 * * * *'),
  STATIC_DIR: z.string().optional(),
  STORAGE_DRIVER: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.enum(['local', 'supabase']).optional()),
  SUPABASE_URL: z.string().trim().optional().transform((v) => (v ? v : undefined)),
  SUPABASE_SERVICE_ROLE_KEY: z.string().trim().optional().transform((v) => (v ? v : undefined)),
  SUPABASE_BUCKET: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9_-]{1,62}$/, 'lowercase letters, digits, - and _ only')
    .default('vaultdrop-files'),
});

/** Where uploaded files are kept: the local disk (UPLOAD_DIR) or a private Supabase Storage bucket. */
export type StorageConfig =
  | { driver: 'local' }
  | { driver: 'supabase'; url: string; serviceKey: string; bucket: string };

export interface AppConfig {
  nodeEnv: 'development' | 'production' | 'test';
  port: number;
  databaseUrl?: string;
  pgliteDir: string;
  uploadDir: string;
  maxFileSizeBytes: number;
  maxDownloadsLimit: number;
  blockedExtensions: Set<string>;
  downloadTicketSecret: string;
  corsOrigins: string[];
  trustProxy: string | number | boolean;
  cleanupCron: string;
  staticDir?: string;
  storage: StorageConfig;
}

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(backendRoot, '..', '..');

/** Paths in .env are relative to the repository root so that every npm script agrees on them. */
const resolveFromRoot = (p: string) => (path.isAbsolute(p) ? p : path.resolve(repoRoot, p));

function parseTrustProxy(value: string | undefined): string | number | boolean {
  if (!value) return false;
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const e = parsed.data;

  let secret = e.DOWNLOAD_TICKET_SECRET;
  if (!secret || secret.length < 32) {
    if (e.NODE_ENV === 'production') {
      throw new Error('DOWNLOAD_TICKET_SECRET must be set to at least 32 characters in production');
    }
    // Development only: an ephemeral secret just invalidates outstanding download tickets on restart.
    secret = crypto.randomBytes(32).toString('base64url');
  }

  if (e.NODE_ENV === 'production' && !e.DATABASE_URL) {
    throw new Error('DATABASE_URL is required in production (the embedded PGlite database is for local development only)');
  }

  // Supabase Storage is used when chosen explicitly, or by default when its URL is configured.
  const driver = e.STORAGE_DRIVER ?? (e.SUPABASE_URL ? 'supabase' : 'local');
  let storage: StorageConfig = { driver: 'local' };
  if (driver === 'supabase') {
    if (!e.SUPABASE_URL || !e.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error('Supabase Storage needs both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
    }
    let url: URL;
    try {
      url = new URL(e.SUPABASE_URL);
    } catch {
      throw new Error('SUPABASE_URL must be the project URL, e.g. https://abcd.supabase.co');
    }
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
      throw new Error('SUPABASE_URL must use https');
    }
    storage = { driver: 'supabase', url: url.origin, serviceKey: e.SUPABASE_SERVICE_ROLE_KEY, bucket: e.SUPABASE_BUCKET };
  }

  const defaultStatic = path.resolve(repoRoot, 'apps', 'frontend', 'dist');
  // The built frontend is served only in production (or when STATIC_DIR is set explicitly). In development the
  // UI runs on Vite at :3000; serving a stale dist/ build from :4000 would show an outdated interface.
  const staticDir = e.STATIC_DIR
    ? resolveFromRoot(e.STATIC_DIR)
    : e.NODE_ENV === 'production' && fs.existsSync(defaultStatic)
      ? defaultStatic
      : undefined;

  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    pgliteDir: resolveFromRoot(e.PGLITE_DIR),
    uploadDir: resolveFromRoot(e.UPLOAD_DIR),
    maxFileSizeBytes: e.MAX_FILE_SIZE_BYTES,
    maxDownloadsLimit: e.MAX_DOWNLOADS_LIMIT,
    blockedExtensions: new Set(csv(e.BLOCKED_EXTENSIONS)),
    downloadTicketSecret: secret,
    corsOrigins: e.CORS_ORIGIN ? csv(e.CORS_ORIGIN).map((o) => o.replace(/\/$/, '')) : [],
    trustProxy: parseTrustProxy(e.TRUST_PROXY),
    cleanupCron: e.CLEANUP_CRON,
    staticDir,
    storage,
  };
}

/** Loads <repo>/.env into process.env (existing variables win). Missing file is fine. */
export function loadEnvFile(): void {
  const envPath = path.join(repoRoot, '.env');
  if (fs.existsSync(envPath)) process.loadEnvFile(envPath);
}
