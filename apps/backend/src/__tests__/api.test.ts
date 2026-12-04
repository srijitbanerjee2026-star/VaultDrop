import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CleanupService } from '../security/cleanup.js';
import { createTestContext, storedKeys, tmpFileNames, type TestContext } from './helpers.js';

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestContext();
});
afterEach(async () => {
  await ctx.close();
});

async function waitFor(cond: () => Promise<boolean>, timeoutMs = 3000) {
  const end = Date.now() + timeoutMs;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}

const CONTENT = Buffer.from('hello vaultdrop — ünïcode content\n'.repeat(20));

async function uploadFile(
  opts: { expiry?: string; maxDownloads?: string; password?: string; name?: string; content?: Buffer } = {},
) {
  let req = request(ctx.app)
    .post('/api/files')
    .field('expiry', opts.expiry ?? '1h')
    .field('maxDownloads', opts.maxDownloads ?? '3');
  if (opts.password !== undefined) req = req.field('password', opts.password);
  return req.attach('file', opts.content ?? CONTENT, opts.name ?? 'report.txt');
}

async function accessAndDownload(token: string, password?: string) {
  const access = await request(ctx.app).post(`/api/files/${token}/access`).send(password ? { password } : {});
  if (access.status !== 200) return { access, download: null };
  const download = await request(ctx.app).get(access.body.downloadUrl).buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });
  return { access, download };
}

describe('health', () => {
  it('reports ok', async () => {
    const res = await request(ctx.app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('upload', () => {
  it('stores the file under an opaque key and returns tokens without internal paths', async () => {
    const res = await uploadFile();
    expect(res.status).toBe(201);
    expect(res.body.shareToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(res.body.manageToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(res.body.fileName).toBe('report.txt');
    expect(res.body.sizeBytes).toBe(CONTENT.length);
    expect(JSON.stringify(res.body)).not.toContain(ctx.dir.replace(/\\/g, '\\\\'));
    expect(res.body).not.toHaveProperty('storageKey');

    const row = await ctx.getFile(res.body.shareToken);
    expect(row.storageKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(row.manageTokenHash).not.toBe(res.body.manageToken);
    expect(await storedKeys(ctx)).toEqual([row.storageKey]);
    expect(tmpFileNames(ctx)).toEqual([]);
  });

  it('generates unique share tokens', async () => {
    const a = await uploadFile();
    const b = await uploadFile();
    expect(a.body.shareToken).not.toBe(b.body.shareToken);
  });

  it('hashes passwords with bcrypt and never stores plaintext', async () => {
    const res = await uploadFile({ password: 'correct horse' });
    expect(res.status).toBe(201);
    const row = await ctx.getFile(res.body.shareToken);
    expect(row.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect(row.passwordHash).not.toContain('correct horse');
  });

  it.each([
    [{ expiry: '5y' }, 'expiry'],
    [{ maxDownloads: '0' }, 'at least 1'],
    [{ maxDownloads: '101' }, 'at most 100'],
    [{ maxDownloads: 'abc' }, 'number'],
    [{ maxDownloads: '2.5' }, 'whole number'],
    [{ password: 'abc' }, 'at least 4'],
    [{ password: 'x'.repeat(73) }, 'at most 72'],
  ])('rejects invalid options %j', async (opts, msg) => {
    const res = await uploadFile(opts);
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain(msg);
    expect(await storedKeys(ctx)).toEqual([]);
    expect(tmpFileNames(ctx)).toEqual([]);
  });

  it('requires a file', async () => {
    const res = await request(ctx.app).post('/api/files').field('expiry', '1h').field('maxDownloads', '1');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('FILE_REQUIRED');
  });

  it('rejects empty files', async () => {
    const res = await uploadFile({ content: Buffer.alloc(0) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('EMPTY_FILE');
  });

  it('rejects blocked file types', async () => {
    const res = await uploadFile({ name: 'setup.EXE' });
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(tmpFileNames(ctx)).toEqual([]);
  });

  it('rejects files over the size limit and leaves no partial file behind', async () => {
    const res = await uploadFile({ content: Buffer.alloc(ctx.config.maxFileSizeBytes + 1, 1) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('FILE_TOO_LARGE');
    await new Promise((r) => setTimeout(r, 50));
    expect(tmpFileNames(ctx)).toEqual([]);
    expect(await storedKeys(ctx)).toEqual([]);
  });

  it('sanitises path components out of file names', async () => {
    const res = await uploadFile({ name: '..\\..\\windows\\evil.txt' });
    expect(res.status).toBe(201);
    expect(res.body.fileName).toBe('evil.txt');
  });
});

describe('recipient metadata', () => {
  it('shows file details for unprotected shares', async () => {
    const up = await uploadFile();
    const res = await request(ctx.app).get(`/api/files/${up.body.shareToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ requiresPassword: false, fileName: 'report.txt', downloadsRemaining: 3, maxDownloads: 3 });
  });

  it('withholds file details for password-protected shares', async () => {
    const up = await uploadFile({ password: 'secret-pass' });
    const res = await request(ctx.app).get(`/api/files/${up.body.shareToken}`);
    expect(res.status).toBe(200);
    expect(res.body.requiresPassword).toBe(true);
    expect(res.body).not.toHaveProperty('fileName');
    expect(res.body).not.toHaveProperty('sizeBytes');
  });

  it.each(['nope', '../../etc/passwd', '%2e%2e%2fsecret', 'A'.repeat(43)])('returns 404 for unknown or malformed token %s', async (t) => {
    const res = await request(ctx.app).get(`/api/files/${t}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('download', () => {
  it('downloads the exact bytes with a safe Content-Disposition and counts the download', async () => {
    const up = await uploadFile({ name: 'résumé "final".txt' });
    const { access, download } = await accessAndDownload(up.body.shareToken);
    expect(access.status).toBe(200);
    expect(download!.status).toBe(200);
    expect(Buffer.compare(download!.body as Buffer, CONTENT)).toBe(0);
    expect(download!.headers['content-type']).toBe('application/octet-stream');
    expect(download!.headers['content-disposition']).toContain("filename*=UTF-8''r%C3%A9sum%C3%A9%20final.txt"); // quotes are stripped by the sanitiser
    // Accounting settles just after the last byte is handed to the socket.
    await waitFor(async () => (await ctx.getFile(up.body.shareToken)).activeDownloads === 0);
    expect((await ctx.getFile(up.body.shareToken)).downloadCount).toBe(1);
  });

  it('refuses downloads without a valid ticket', async () => {
    const up = await uploadFile();
    const t = up.body.shareToken;
    for (const q of ['', '?ticket=bogus', `?ticket=${Math.floor(Date.now() / 1000) + 60}.${'A'.repeat(43)}`]) {
      const res = await request(ctx.app).get(`/api/files/${t}/download${q}`);
      expect(res.status).toBe(403);
    }
    expect((await ctx.getFile(t)).downloadCount).toBe(0);
  });

  it('does not accept a ticket issued for another share', async () => {
    const a = await uploadFile();
    const b = await uploadFile();
    const access = await request(ctx.app).post(`/api/files/${a.body.shareToken}/access`).send({});
    const ticket = new URL(access.body.downloadUrl, 'http://x').searchParams.get('ticket');
    const res = await request(ctx.app).get(`/api/files/${b.body.shareToken}/download?ticket=${ticket}`);
    expect(res.status).toBe(403);
  });

  it('enforces the download limit', async () => {
    const up = await uploadFile({ maxDownloads: '2' });
    const t = up.body.shareToken;
    expect((await accessAndDownload(t)).download!.status).toBe(200);
    expect((await accessAndDownload(t)).download!.status).toBe(200);
    const third = await accessAndDownload(t);
    expect(third.access.status).toBe(410);
    expect(third.access.body.error.code).toBe('LIMIT_EXHAUSTED');
    expect((await request(ctx.app).get(`/api/files/${t}`)).body.error.code).toBe('LIMIT_EXHAUSTED');
  });

  it('never exceeds the limit under concurrent download attempts', async () => {
    const up = await uploadFile({ maxDownloads: '3' });
    const t = up.body.shareToken;
    const access = await request(ctx.app).post(`/api/files/${t}/access`).send({});
    const url = access.body.downloadUrl as string;
    const results = await Promise.all(Array.from({ length: 12 }, () => request(ctx.app).get(url)));
    const ok = results.filter((r) => r.status === 200).length;
    expect(ok).toBe(3);
    expect(results.filter((r) => r.status === 410).length).toBe(9);
    const row = await ctx.getFile(t);
    expect(row.downloadCount).toBe(3);
    await waitFor(async () => (await ctx.getFile(t)).activeDownloads === 0);
  });

  it('refunds the slot when the client disconnects mid-download', async () => {
    await ctx.close();
    ctx = await createTestContext({ config: { maxFileSizeBytes: 64 * 1024 * 1024 } });
    const big = Buffer.alloc(32 * 1024 * 1024, 7);
    const up = await uploadFile({ maxDownloads: '1', content: big, name: 'big.bin' });
    expect(up.status).toBe(201);
    const t = up.body.shareToken;
    const access = await request(ctx.app).post(`/api/files/${t}/access`).send({});

    const server = ctx.app.listen(0);
    const { port } = server.address() as AddressInfo;
    await new Promise<void>((resolve) => {
      const req = http.get(`http://127.0.0.1:${port}${access.body.downloadUrl}`, (res) => {
        expect(res.statusCode).toBe(200);
        res.once('data', () => {
          req.destroy();
          resolve();
        });
      });
      req.on('error', () => undefined);
    });
    // Wait for the server to notice the disconnect and settle accounting.
    await waitFor(async () => (await ctx.getFile(t)).activeDownloads === 0, 10_000);
    server.close();

    const row = await ctx.getFile(t);
    expect(row.activeDownloads).toBe(0);
    expect(row.downloadCount).toBe(0);
    // The single allowed download is still available.
    const retry = await accessAndDownload(t);
    expect(retry.download!.status).toBe(200);
    expect((retry.download!.body as Buffer).length).toBe(big.length);
  }, 30_000);

  it('refuses expired links even when downloads remain', async () => {
    const up = await uploadFile({ maxDownloads: '10' });
    const t = up.body.shareToken;
    const access = await request(ctx.app).post(`/api/files/${t}/access`).send({});
    await ctx.setFile(t, { expiresAt: new Date(Date.now() - 1000) });

    const meta = await request(ctx.app).get(`/api/files/${t}`);
    expect(meta.status).toBe(410);
    expect(meta.body.error.code).toBe('EXPIRED');
    expect((await ctx.getFile(t)).status).toBe('expired');
    // A ticket obtained before expiry is useless after it.
    const dl = await request(ctx.app).get(access.body.downloadUrl);
    expect(dl.status).toBe(410);
    expect((await ctx.getFile(t)).downloadCount).toBe(0);
  });

  it('reports a missing stored file as unavailable and does not consume the download', async () => {
    const up = await uploadFile();
    const t = up.body.shareToken;
    await ctx.storage.remove((await ctx.getFile(t)).storageKey);
    const { download } = await accessAndDownload(t);
    expect(download!.status).toBe(410);
    expect((await ctx.getFile(t)).downloadCount).toBe(0);
  });
});

describe('password protection', () => {
  it('requires the correct password before issuing a download ticket', async () => {
    const up = await uploadFile({ password: 'open sesame' });
    const t = up.body.shareToken;

    const none = await request(ctx.app).post(`/api/files/${t}/access`).send({});
    expect(none.status).toBe(401);
    expect(none.body.error.code).toBe('PASSWORD_REQUIRED');

    const wrong = await request(ctx.app).post(`/api/files/${t}/access`).send({ password: 'open sesam' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('INVALID_PASSWORD');
    expect(JSON.stringify(wrong.body)).not.toContain('open sesam');

    const { access, download } = await accessAndDownload(t, 'open sesame');
    expect(access.status).toBe(200);
    expect(access.body.fileName).toBe('report.txt');
    expect(download!.status).toBe(200);
  });

  it('rejects malformed access bodies', async () => {
    const up = await uploadFile();
    const res = await request(ctx.app).post(`/api/files/${up.body.shareToken}/access`).send({ password: 42 });
    expect(res.status).toBe(400);
  });
});

describe('brute-force protection', () => {
  it('locks a share after repeated wrong passwords, even for the right one', async () => {
    await ctx.close();
    ctx = await createTestContext({ limits: { failedPasswordsPerShareAndIpPer15m: 3 } });
    const up = await uploadFile({ password: 'right-password' });
    const t = up.body.shareToken;
    for (let i = 0; i < 3; i++) {
      expect((await request(ctx.app).post(`/api/files/${t}/access`).send({ password: 'wrong' })).status).toBe(401);
    }
    const locked = await request(ctx.app).post(`/api/files/${t}/access`).send({ password: 'right-password' });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('rate limits uploads per client', async () => {
    await ctx.close();
    ctx = await createTestContext({ limits: { uploadsPerHour: 2 } });
    expect((await uploadFile()).status).toBe(201);
    expect((await uploadFile()).status).toBe(201);
    expect((await uploadFile()).status).toBe(429);
  });
});

describe('sender management', () => {
  it('shows status to the owner and hides it from anyone else', async () => {
    const up = await uploadFile();
    const { id, manageToken } = up.body;
    const own = await request(ctx.app).get(`/api/manage/${id}`).set('Authorization', `Bearer ${manageToken}`);
    expect(own.status).toBe(200);
    expect(own.body).toMatchObject({ state: 'ACTIVE', downloadCount: 0, maxDownloads: 3, fileName: 'report.txt' });

    const other = await uploadFile();
    const wrong = await request(ctx.app).get(`/api/manage/${id}`).set('Authorization', `Bearer ${other.body.manageToken}`);
    expect(wrong.status).toBe(404);
    expect((await request(ctx.app).get(`/api/manage/${id}`)).status).toBe(404);
  });

  it('lets the owner revoke a share immediately', async () => {
    const up = await uploadFile();
    const { id, manageToken, shareToken } = up.body;
    const del = await request(ctx.app).delete(`/api/manage/${id}`).set('Authorization', `Bearer ${manageToken}`);
    expect(del.status).toBe(204);
    const meta = await request(ctx.app).get(`/api/files/${shareToken}`);
    expect(meta.status).toBe(410);
    expect(meta.body.error.code).toBe('REVOKED');
  });

  it('still reports REVOKED after cleanup has removed the file', async () => {
    const up = await uploadFile();
    const { id, manageToken, shareToken } = up.body;
    await request(ctx.app).delete(`/api/manage/${id}`).set('Authorization', `Bearer ${manageToken}`);
    await new CleanupService(ctx.handle.db, ctx.storage).run();
    expect((await ctx.getFile(shareToken)).status).toBe('deleted');
    expect((await request(ctx.app).get(`/api/files/${shareToken}`)).body.error.code).toBe('REVOKED');
  });
});

describe('error handling', () => {
  it('returns JSON errors for unknown API routes and bad JSON', async () => {
    expect((await request(ctx.app).get('/api/nope')).body.error.code).toBe('NOT_FOUND');
    const bad = await request(ctx.app).post('/api/files/x/access').set('Content-Type', 'application/json').send('{bad');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_JSON');
  });
});

describe('public config', () => {
  it('exposes upload constraints', async () => {
    const res = await request(ctx.app).get('/api/config');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      maxFileSizeBytes: ctx.config.maxFileSizeBytes,
      maxDownloadsLimit: 100,
      expiryOptions: ['10m', '1h', '24h', '7d'],
      blockedExtensions: ['bat', 'exe'],
    });
  });
});

describe('cross-origin frontend (CORS_ORIGIN)', () => {
  it('allows only the configured frontend origin', async () => {
    const cors = await createTestContext({ config: { corsOrigins: ['https://vaultdrop.vercel.app'] } });
    try {
      const pre = await request(cors.app)
        .options('/api/files')
        .set('Origin', 'https://vaultdrop.vercel.app')
        .set('Access-Control-Request-Method', 'POST');
      expect(pre.status).toBeLessThan(300);
      expect(pre.headers['access-control-allow-origin']).toBe('https://vaultdrop.vercel.app');

      const ok = await request(cors.app).get('/api/config').set('Origin', 'https://vaultdrop.vercel.app');
      expect(ok.headers['access-control-allow-origin']).toBe('https://vaultdrop.vercel.app');

      const other = await request(cors.app).get('/api/config').set('Origin', 'https://evil.example');
      expect(other.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      await cors.close();
    }
  });

  it('sends no CORS headers when CORS_ORIGIN is unset', async () => {
    const res = await request(ctx.app).get('/api/config').set('Origin', 'https://vaultdrop.vercel.app');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
