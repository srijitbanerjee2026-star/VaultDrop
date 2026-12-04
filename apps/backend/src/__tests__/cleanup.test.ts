import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CleanupService } from '../security/cleanup.js';
import { StoragePathError } from '../storage/localStorage.js';
import { createTestContext, storedKeys, type TestContext } from './helpers.js';

let ctx: TestContext;
let cleanup: CleanupService;
beforeEach(async () => {
  ctx = await createTestContext();
  cleanup = new CleanupService(ctx.handle.db, ctx.storage);
});
afterEach(async () => {
  await ctx.close();
});

async function upload(maxDownloads = '3') {
  const res = await request(ctx.app)
    .post('/api/files')
    .field('expiry', '1h')
    .field('maxDownloads', maxDownloads)
    .attach('file', Buffer.from('data'), 'a.txt');
  expect(res.status).toBe(201);
  const row = await ctx.getFile(res.body.shareToken);
  return { token: res.body.shareToken as string, key: row.storageKey };
}

const past = (ms = 1000) => new Date(Date.now() - ms);

describe('cleanup', () => {
  it('leaves active, unexpired shares alone', async () => {
    const { token, key } = await upload();
    const r = await cleanup.run();
    expect(r.claimed).toBe(0);
    expect((await ctx.getFile(token)).status).toBe('active');
    expect(await storedKeys(ctx)).toEqual([key]);
  });

  it('marks expired shares, deletes their files and keeps a tombstone', async () => {
    const { token } = await upload('10');
    await ctx.setFile(token, { expiresAt: past() });
    const r = await cleanup.run();
    expect(r).toMatchObject({ markedExpired: 1, claimed: 1, deletedFiles: 1, failedDeletions: 0 });
    const row = await ctx.getFile(token);
    expect(row.status).toBe('deleted');
    expect(row.deletedAt).not.toBeNull();
    expect(await storedKeys(ctx)).toEqual([]);
    const meta = await request(ctx.app).get(`/api/files/${token}`);
    expect(meta.status).toBe(410);
    expect(meta.body.error.code).toBe('EXPIRED');
  });

  it('deletes files whose download limit is used up', async () => {
    const { token } = await upload('2');
    await ctx.setFile(token, { downloadCount: 2 });
    await cleanup.run();
    expect((await ctx.getFile(token)).status).toBe('deleted');
    expect(await storedKeys(ctx)).toEqual([]);
    expect((await request(ctx.app).get(`/api/files/${token}`)).body.error.code).toBe('LIMIT_EXHAUSTED');
  });

  it('does not delete a file while a download is streaming, unless that download is stale', async () => {
    const { token } = await upload('1');
    await ctx.setFile(token, { downloadCount: 1, activeDownloads: 1, lastDownloadStartedAt: new Date() });
    await cleanup.run();
    expect((await ctx.getFile(token)).status).toBe('active');
    expect((await storedKeys(ctx)).length).toBe(1);

    await ctx.setFile(token, { lastDownloadStartedAt: past(2 * 60 * 60 * 1000) });
    await cleanup.run();
    expect((await ctx.getFile(token)).status).toBe('deleted');
  });

  it('treats an already-missing file as deleted', async () => {
    const { token, key } = await upload();
    await ctx.storage.remove(key);
    await ctx.setFile(token, { expiresAt: past() });
    const r = await cleanup.run();
    expect(r.deletedFiles).toBe(1);
    expect((await ctx.getFile(token)).status).toBe('deleted');
  });

  it('resumes an interrupted run: stale "deleting" claims are retried, fresh ones are left alone', async () => {
    const { token } = await upload();
    await ctx.setFile(token, { status: 'deleting', cleanupClaimedAt: new Date() });
    await cleanup.run();
    expect((await ctx.getFile(token)).status).toBe('deleting');

    await ctx.setFile(token, { cleanupClaimedAt: past(60 * 60 * 1000) });
    await cleanup.run();
    expect((await ctx.getFile(token)).status).toBe('deleted');
    expect(await storedKeys(ctx)).toEqual([]);
  });

  it('deletes revoked shares', async () => {
    const { token } = await upload();
    await ctx.setFile(token, { status: 'revoked' });
    await cleanup.run();
    expect((await ctx.getFile(token)).status).toBe('deleted');
  });

  it('purges old tombstones', async () => {
    const { token } = await upload();
    await ctx.setFile(token, { expiresAt: past() });
    await cleanup.run();
    await ctx.setFile(token, { deletedAt: past(8 * 24 * 60 * 60 * 1000) });
    const r = await cleanup.run();
    expect(r.purgedTombstones).toBe(1);
    expect(await ctx.getFile(token)).toBeUndefined();
  });

  it('sweeps abandoned temp uploads and unreferenced files only after a grace period', async () => {
    const fresh = path.join(ctx.storage.tmpDir, 'fresh.part');
    const old = path.join(ctx.storage.tmpDir, 'old.part');
    const orphan = path.join(ctx.storage.root, '0b7c2f1e-1111-4222-8333-944455556666');
    for (const p of [fresh, old, orphan]) fs.writeFileSync(p, 'x');
    const longAgo = past(2 * 60 * 60 * 1000);
    fs.utimesSync(old, longAgo, longAgo);

    let r = await cleanup.run();
    expect(r.sweptTempFiles).toBe(1);
    expect(r.sweptOrphans).toBe(0);
    expect(fs.existsSync(fresh)).toBe(true);
    expect(fs.existsSync(old)).toBe(false);

    fs.utimesSync(orphan, longAgo, longAgo);
    const { key } = await upload();
    r = await cleanup.run();
    expect(r.sweptOrphans).toBe(1);
    expect(await storedKeys(ctx)).toEqual([key]);
  });

  it('never lets two runs overlap', async () => {
    const a = cleanup.run();
    const b = cleanup.run();
    expect(a).toBe(b);
    await a;
  });
});

describe('storage path safety', () => {
  it.each(['../etc/passwd', '..\\..\\x', '/abs', 'not-a-uuid', '0b7c2f1e-1111-4222-8333-944455556666/../../x'])(
    'refuses key %s',
    (key) => {
      expect(() => ctx.storage.pathFor(key)).toThrow(StoragePathError);
    },
  );

  it('refuses temp paths outside the temp directory', async () => {
    await expect(ctx.storage.removeTmp(path.join(ctx.dir, '..', 'x.part'))).rejects.toThrow(StoragePathError);
  });
});
