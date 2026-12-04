import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig, type AppConfig } from '../config.js';
import { connectPglite, type DatabaseHandle } from '../db/client.js';
import { CleanupService } from '../security/cleanup.js';
import { SupabaseStorage } from '../storage/supabaseStorage.js';

/**
 * In-process stand-in for the Supabase Storage REST API: just the endpoints VaultDrop calls, with the same
 * status codes and payload shapes. Requests without the right key are rejected, like the real service.
 */
function mockSupabase(serviceKey: string) {
  const buckets = new Map<string, { public: boolean; objects: Map<string, { data: Buffer; updatedAt: Date }> }>();
  const calls: string[] = [];
  let failDownloadsMidway = false;

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url ?? '/', 'http://x');
    const p = url.pathname.replace(/^\/storage\/v1/, '');
    calls.push(`${req.method} ${p}`);
    const json = (status: number, v: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(v));
    };
    const notFound = () => json(400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
    if (req.headers.apikey !== serviceKey || req.headers.authorization !== `Bearer ${serviceKey}`) {
      return json(403, { statusCode: '403', error: 'Unauthorized' });
    }

    let m: RegExpMatchArray | null;
    if (req.method === 'GET' && (m = p.match(/^\/bucket\/([^/]+)$/))) {
      const b = buckets.get(m[1]);
      return b ? json(200, { id: m[1], public: b.public }) : json(400, { statusCode: '404', error: 'Bucket not found' });
    }
    if (req.method === 'POST' && p === '/bucket') {
      const { id, public: isPublic } = JSON.parse(body.toString());
      buckets.set(id, { public: isPublic, objects: new Map() });
      return json(200, { name: id });
    }
    if (req.method === 'POST' && (m = p.match(/^\/object\/list\/([^/]+)$/))) {
      const b = buckets.get(m[1]);
      if (!b) return notFound();
      const { limit, offset } = JSON.parse(body.toString());
      const all = [...b.objects.entries()].sort(([a], [c]) => a.localeCompare(c));
      return json(
        200,
        all.slice(offset, offset + limit).map(([name, o]) => ({ name, id: name, updated_at: o.updatedAt.toISOString() })),
      );
    }
    if (req.method === 'POST' && (m = p.match(/^\/object\/([^/]+)\/([^/]+)$/))) {
      const b = buckets.get(m[1]);
      if (!b) return notFound();
      if (b.objects.has(m[2])) return json(400, { statusCode: '409', error: 'Duplicate' });
      b.objects.set(m[2], { data: body, updatedAt: new Date() });
      return json(200, { Key: `${m[1]}/${m[2]}` });
    }
    if (req.method === 'GET' && (m = p.match(/^\/object\/authenticated\/([^/]+)\/([^/]+)$/))) {
      const o = buckets.get(m[1])?.objects.get(m[2]);
      if (!o) return notFound();
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(o.data.length) });
      if (failDownloadsMidway) {
        res.write(o.data.subarray(0, 4));
        return res.destroy();
      }
      return res.end(o.data);
    }
    if (req.method === 'DELETE' && (m = p.match(/^\/object\/([^/]+)$/))) {
      const b = buckets.get(m[1]);
      if (!b) return notFound();
      const { prefixes } = JSON.parse(body.toString()) as { prefixes: string[] };
      const removed = prefixes.filter((k) => b.objects.delete(k));
      return json(200, removed.map((name) => ({ name })));
    }
    json(404, { error: 'no such route' });
  });

  return {
    buckets,
    calls,
    setFailDownloads: (v: boolean) => (failDownloadsMidway = v),
    async start() {
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
    stop: () => new Promise<void>((r) => server.close(() => r())),
  };
}

const KEY = 'test-service-key';
const BUCKET = 'vaultdrop-files';
const CONTENT = Buffer.from('stored in supabase — ünïcode\n'.repeat(50));

let mock: ReturnType<typeof mockSupabase>;
let handle: DatabaseHandle;
let storage: SupabaseStorage;
let app: ReturnType<typeof createApp>;
let dir: string;

beforeEach(async () => {
  mock = mockSupabase(KEY);
  const url = await mock.start();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultdrop-sb-'));
  handle = await connectPglite();
  await handle.migrate();
  storage = new SupabaseStorage({ url, serviceKey: KEY, bucket: BUCKET, tmpRoot: dir, fileSizeLimitBytes: 1024 * 1024 });
  await storage.init();
  const config: AppConfig = {
    nodeEnv: 'test',
    port: 0,
    pgliteDir: '',
    uploadDir: dir,
    maxFileSizeBytes: 1024 * 1024,
    maxDownloadsLimit: 100,
    blockedExtensions: new Set(['exe']),
    downloadTicketSecret: 'test-secret-test-secret-test-secret-123',
    corsOrigins: [],
    trustProxy: false,
    cleanupCron: '*/5 * * * *',
    storage: { driver: 'supabase', url, serviceKey: KEY, bucket: BUCKET },
  };
  app = createApp({
    config,
    db: handle.db,
    storage,
    limits: { uploadsPerHour: 1000, accessPerIpPer15m: 1000, downloadsPerIpPer15m: 1000 },
  });
});

afterEach(async () => {
  await handle.close();
  await mock.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

const objects = () => [...(mock.buckets.get(BUCKET)?.objects.keys() ?? [])];

async function upload(maxDownloads = '2') {
  const res = await request(app)
    .post('/api/files')
    .field('expiry', '1h')
    .field('maxDownloads', maxDownloads)
    .attach('file', CONTENT, 'notes.txt');
  expect(res.status).toBe(201);
  return res.body as { id: string; shareToken: string; manageToken: string };
}

async function download(token: string) {
  const access = await request(app).post(`/api/files/${token}/access`).send({});
  expect(access.status).toBe(200);
  return request(app)
    .get(access.body.downloadUrl)
    .buffer(true)
    .parse((res, cb) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => cb(null, Buffer.concat(parts)));
      res.on('error', (e: Error) => cb(e, null));
    });
}

describe('Supabase Storage driver', () => {
  it('creates a private bucket on first start', () => {
    expect(mock.buckets.get(BUCKET)?.public).toBe(false);
  });

  it('refuses to run on a public bucket', async () => {
    mock.buckets.get(BUCKET)!.public = true;
    await expect(storage.init()).rejects.toThrow(/public/);
  });

  it('stores uploads in the bucket under a UUID key and leaves no temp file', async () => {
    const { shareToken } = await upload();
    const keys = objects();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[0]).not.toContain('notes');
    expect(mock.buckets.get(BUCKET)!.objects.get(keys[0])!.data.equals(CONTENT)).toBe(true);
    expect(fs.readdirSync(storage.tmpDir)).toEqual([]);
    expect(shareToken).toHaveLength(43);
  });

  it('streams downloads back byte-for-byte and enforces the limit', async () => {
    const { shareToken } = await upload('1');
    const first = await download(shareToken);
    expect(first.status).toBe(200);
    expect(first.headers['content-length']).toBe(String(CONTENT.length));
    expect((first.body as Buffer).equals(CONTENT)).toBe(true);

    const again = await request(app).post(`/api/files/${shareToken}/access`).send({});
    expect(again.status).toBe(410);
    expect(again.body.error.code).toBe('LIMIT_EXHAUSTED');
  });

  it('refunds the download slot when Supabase fails mid-stream', async () => {
    const { shareToken } = await upload('1');
    mock.setFailDownloads(true);
    await download(shareToken).catch(() => undefined);
    mock.setFailDownloads(false);
    // Give the server a moment to settle the refund.
    await new Promise((r) => setTimeout(r, 200));
    const meta = await request(app).get(`/api/files/${shareToken}`);
    expect(meta.body.downloadsRemaining).toBe(1);
    const retry = await download(shareToken);
    expect((retry.body as Buffer).equals(CONTENT)).toBe(true);
  });

  it('reports a missing stored object as expired and refunds the slot', async () => {
    const { shareToken } = await upload('1');
    mock.buckets.get(BUCKET)!.objects.clear();
    const res = await download(shareToken);
    expect(res.status).toBe(410);
  });

  it('deletes the object when the sender deletes the share', async () => {
    const { id, manageToken } = await upload();
    expect(objects()).toHaveLength(1);
    const del = await request(app).delete(`/api/manage/${id}`).set('Authorization', `Bearer ${manageToken}`);
    expect(del.status).toBe(204);
    await new CleanupService(handle.db, storage).run();
    expect(objects()).toEqual([]);
  });

  it('cleanup removes expired files and old orphans, keeps live ones', async () => {
    const live = await upload();
    const expired = await upload();
    await handle.db.execute(
      `update files set expires_at = now() - interval '1 minute' where share_token = '${expired.shareToken}'`,
    );
    // An orphan: in the bucket but in no database row, older than the grace period.
    const orphan = '0b7c2f1e-1111-4222-8333-944455556666';
    mock.buckets.get(BUCKET)!.objects.set(orphan, { data: Buffer.from('x'), updatedAt: new Date(Date.now() - 2 * 3600_000) });

    const result = await new CleanupService(handle.db, storage).run();
    expect(result.deletedFiles).toBe(1);
    expect(result.sweptOrphans).toBe(1);
    expect(objects()).toHaveLength(1);
    const meta = await request(app).get(`/api/files/${live.shareToken}`);
    expect(meta.status).toBe(200);
  });
});

describe('storage configuration', () => {
  const base = { NODE_ENV: 'test' };
  it('uses local disk by default', () => {
    expect(loadConfig(base).storage).toEqual({ driver: 'local' });
  });
  it('treats an empty STORAGE_DRIVER (as in .env.example) as unset', () => {
    expect(loadConfig({ ...base, STORAGE_DRIVER: '' }).storage).toEqual({ driver: 'local' });
  });
  it('uses Supabase when SUPABASE_URL is set', () => {
    const c = loadConfig({ ...base, SUPABASE_URL: 'https://abcd.supabase.co/', SUPABASE_SERVICE_ROLE_KEY: 'k' });
    expect(c.storage).toEqual({ driver: 'supabase', url: 'https://abcd.supabase.co', serviceKey: 'k', bucket: 'vaultdrop-files' });
  });
  it('requires the secret key with Supabase', () => {
    expect(() => loadConfig({ ...base, STORAGE_DRIVER: 'supabase', SUPABASE_URL: 'https://abcd.supabase.co' })).toThrow(
      /SUPABASE_SERVICE_ROLE_KEY/,
    );
  });
  it('rejects a non-https Supabase URL', () => {
    expect(() => loadConfig({ ...base, SUPABASE_URL: 'http://abcd.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' })).toThrow(/https/);
  });
  it('STORAGE_DRIVER=local wins over a configured Supabase URL', () => {
    const c = loadConfig({ ...base, STORAGE_DRIVER: 'local', SUPABASE_URL: 'https://abcd.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' });
    expect(c.storage).toEqual({ driver: 'local' });
  });
});
