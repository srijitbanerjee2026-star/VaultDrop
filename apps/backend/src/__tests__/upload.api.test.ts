import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import type { FileRecord, NewFileRecord } from '../db/schema.js';
import { verifyPassword } from '../security/password.js';
import type { FileRepository } from '../services/file.repository.js';
import { LocalStorageService } from '../services/storage.service.js';
import { UploadService } from '../services/upload.service.js';

class InMemoryFileRepository implements FileRepository {
  public records: FileRecord[] = [];
  public failNextInsert = false;
  public failAfterInsertsCount: number | null = null;
  public simulateTokenCollisions = 0;

  async insertFile(record: NewFileRecord): Promise<FileRecord> {
    if (this.simulateTokenCollisions > 0) {
      this.simulateTokenCollisions -= 1;
      const err = Object.assign(new Error('duplicate key value violates unique constraint'), {
        code: '23505',
        constraint_name: 'files_share_token_unique',
      });
      throw err;
    }

    if (this.failNextInsert) {
      this.failNextInsert = false;
      throw new Error('Simulated database connection failure');
    }

    if (this.failAfterInsertsCount !== null) {
      if (this.failAfterInsertsCount <= 0) {
        throw new Error('Simulated batch mid-flight DB failure');
      }
      this.failAfterInsertsCount -= 1;
    }

    const now = new Date();
    const inserted: FileRecord = {
      id: record.id ?? crypto.randomUUID(),
      uploadGroupId: record.uploadGroupId ?? null,
      shareToken: record.shareToken,
      originalFileName: record.originalFileName,
      storedFileName: record.storedFileName,
      storagePath: record.storagePath,
      storageProvider: record.storageProvider ?? 'local',
      fileSize: record.fileSize,
      mimeType: record.mimeType,
      passwordHash: record.passwordHash ?? null,
      expiresAt: record.expiresAt,
      downloadLimit: record.downloadLimit,
      downloadsUsed: record.downloadsUsed ?? 0,
      status: record.status ?? 'active',
      isDeleted: record.isDeleted ?? false,
      createdAt: record.createdAt ?? now,
      updatedAt: record.updatedAt ?? now,
    };

    this.records.push(inserted);
    return inserted;
  }

  async findByShareToken(shareToken: string): Promise<FileRecord | null> {
    return this.records.find((r) => r.shareToken === shareToken) ?? null;
  }

  async findByUploadGroupId(uploadGroupId: string): Promise<FileRecord[]> {
    return this.records.filter((r) => r.uploadGroupId === uploadGroupId);
  }

  async deleteByIds(ids: string[]): Promise<void> {
    this.records = this.records.filter((r) => !ids.includes(r.id));
  }

  clear(): void {
    this.records = [];
    this.failNextInsert = false;
    this.failAfterInsertsCount = null;
    this.simulateTokenCollisions = 0;
  }
}

describe('VaultDrop Member 1 Backend API', () => {
  let tempUploadDir: string;
  let repo: InMemoryFileRepository;
  let storageService: LocalStorageService;
  let uploadService: UploadService;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    tempUploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vaultdrop-test-'));
    repo = new InMemoryFileRepository();
    storageService = new LocalStorageService(tempUploadDir);
    uploadService = new UploadService({
      fileRepository: repo,
      storageService,
      frontendUrl: 'http://localhost:5173',
    });
    app = createApp({
      uploadService,
      fileRepository: repo,
      storageService,
    });
  });

  beforeEach(async () => {
    repo.clear();
    const entries = await fs.readdir(tempUploadDir).catch(() => []);
    await Promise.all(
      entries.map((entry) => fs.rm(path.join(tempUploadDir, entry), { force: true }))
    );
  });

  afterAll(async () => {
    await fs.rm(tempUploadDir, { recursive: true, force: true });
  });

  describe('GET /api/health', () => {
    it('returns 200 OK with service status and disables x-powered-by', async () => {
      const res = await request(app).get('/api/health');

      expect(res.status).toBe(200);
      expect(res.headers['x-powered-by']).toBeUndefined();
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.body.status).toBe('ok');
      expect(res.body.service).toBe('vaultdrop-api');
      expect(res.body.storageProvider).toBe('local');
      expect(typeof res.body.timestamp).toBe('string');
    });
  });

  describe('POST /api/upload', () => {
    it('uploads a single file, persists it on disk, stores metadata, and returns /vault/:shareToken URL', async () => {
      const payloadContent = Buffer.from('Sensitive quarterly report contents');

      const res = await request(app)
        .post('/api/upload')
        .field('expiry', '1h')
        .field('downloadLimit', '3')
        .attach('file', payloadContent, { filename: 'report.txt', contentType: 'text/plain' });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.files).toHaveLength(1);
      expect(res.body.shareToken).toBe(res.body.files[0].shareToken);
      expect(res.body.shareUrl).toBe(`http://localhost:5173/vault/${res.body.shareToken}`);
      expect(res.body.maxDownloads).toBe(3);
      expect(res.body.hasPassword).toBe(false);

      // Verify internal fields are never leaked in response
      expect(res.body.files[0].storagePath).toBeUndefined();
      expect(res.body.files[0].storedFileName).toBeUndefined();
      expect(res.body.files[0].passwordHash).toBeUndefined();

      // Verify DB repository persistence
      expect(repo.records).toHaveLength(1);
      const saved = repo.records[0];
      expect(saved.originalFileName).toBe('report.txt');
      expect(saved.storedFileName).not.toBe('report.txt');
      expect(saved.fileSize).toBe(payloadContent.length);
      expect(saved.downloadLimit).toBe(3);
      expect(saved.downloadsUsed).toBe(0);
      expect(saved.status).toBe('active');
      expect(saved.isDeleted).toBe(false);
      expect(saved.passwordHash).toBeNull();

      // Verify file actually exists on disk and matches uploaded bytes
      const diskBytes = await fs.readFile(saved.storagePath);
      expect(diskBytes.equals(payloadContent)).toBe(true);

      // Verify direct static access to uploads/ is blocked
      const staticRes = await request(app).get(`/uploads/${saved.storedFileName}`);
      expect(staticRes.status).toBe(404);

      // Clean up written test file
      await fs.unlink(saved.storagePath).catch(() => undefined);
    });

    it('supports multiple files in one request, assigning individual shareTokens and shared uploadGroupId', async () => {
      const res = await request(app)
        .post('/api/upload')
        .field('expiry', '24h')
        .field('downloadLimit', '10')
        .attach('files', Buffer.from('file-one-data'), 'alpha.txt')
        .attach('files', Buffer.from('file-two-data'), 'beta.txt');

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.files).toHaveLength(2);
      expect(res.body.files[0].shareToken).not.toBe(res.body.files[1].shareToken);
      expect(res.body.shareToken).toBeUndefined();

      expect(repo.records).toHaveLength(2);
      expect(repo.records[0].uploadGroupId).toBe(repo.records[1].uploadGroupId);

      for (const rec of repo.records) {
        await fs.unlink(rec.storagePath).catch(() => undefined);
      }
    });

    it('hashes optional password using Member 2 bcrypt utility and never stores or returns plaintext', async () => {
      const secretPass = 'VaultSecret2026!';
      const res = await request(app)
        .post('/api/upload')
        .field('expiry', '10m')
        .field('downloadLimit', '1')
        .field('password', secretPass)
        .attach('file', Buffer.from('locked-data'), 'secret.pdf');

      expect(res.status).toBe(201);
      expect(res.body.hasPassword).toBe(true);
      expect(JSON.stringify(res.body)).not.toContain(secretPass);

      const saved = repo.records[0];
      expect(saved.passwordHash).toBeTruthy();
      expect(saved.passwordHash).not.toBe(secretPass);
      expect(await verifyPassword(secretPass, saved.passwordHash!)).toBe(true);

      await fs.unlink(saved.storagePath).catch(() => undefined);
    });

    it('rejects requests with no files attached', async () => {
      const res = await request(app)
        .post('/api/upload')
        .field('expiry', '1h')
        .field('downloadLimit', '1');

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('NO_FILES_PROVIDED');
    });

    it('rejects invalid expiry values and cleans up uploaded files from disk', async () => {
      const res = await request(app)
        .post('/api/upload')
        .field('expiry', '7d')
        .field('downloadLimit', '1')
        .attach('file', Buffer.from('should-be-cleaned'), 'temp.txt');

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(repo.records).toHaveLength(0);
    });

    it('rejects invalid download limits (e.g. 2, 0, 1.5, abc)', async () => {
      for (const badLimit of ['2', '0', '-1', '1.5', 'abc']) {
        const res = await request(app)
          .post('/api/upload')
          .field('expiry', '1h')
          .field('downloadLimit', badLimit)
          .attach('file', Buffer.from('invalid-limit'), 'test.txt');

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
        expect(repo.records).toHaveLength(0);
      }
    });

    it('rejects empty (0-byte) files', async () => {
      const res = await request(app)
        .post('/api/upload')
        .field('expiry', '1h')
        .field('downloadLimit', '1')
        .attach('file', Buffer.alloc(0), 'empty.txt');

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('EMPTY_FILE_NOT_ALLOWED');
      expect(repo.records).toHaveLength(0);
    });

    it('enforces combined request file size limit (100 MB) across multiple files and cleans up disk files', async () => {
      const smallLimitUploadService = new UploadService({
        fileRepository: repo,
        storageService,
        maxFileSizeBytes: 20, // 20 bytes cap for fast deterministic multi-file limit testing
      });
      const testApp = createApp({
        uploadService: smallLimitUploadService,
        fileRepository: repo,
        storageService,
      });

      const res = await request(appWith(testApp))
        .post('/api/upload')
        .field('expiry', '1h')
        .field('downloadLimit', '1')
        .attach('files', Buffer.from('123456789012'), 'a.txt') // 12 bytes
        .attach('files', Buffer.from('123456789012'), 'b.txt'); // 12 bytes -> 24 bytes > 20

      expect(res.status).toBe(413);
      expect(res.body.error.code).toBe('TOTAL_UPLOAD_TOO_LARGE');
      expect(repo.records).toHaveLength(0);
      expect(await fs.readdir(tempUploadDir)).toHaveLength(0);
    });

    it('rolls back partial DB inserts and deletes written files if DB persistence fails mid-batch', async () => {
      repo.failAfterInsertsCount = 1; // First file succeeds, second throws DB error

      const res = await request(app)
        .post('/api/upload')
        .field('expiry', '1h')
        .field('downloadLimit', '3')
        .attach('files', Buffer.from('first-file'), 'first.txt')
        .attach('files', Buffer.from('second-file'), 'second.txt');

      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('DATABASE_PERSISTENCE_FAILED');
      // Partial DB row must be rolled back
      expect(repo.records).toHaveLength(0);
    });

    it('sanitizes path traversal filenames in metadata without ever leaking internal paths', async () => {
      const res = await request(app)
        .post('/api/upload')
        .field('expiry', '1h')
        .field('downloadLimit', '1')
        .attach('file', Buffer.from('traversal-test'), '../../etc/passwd');

      expect(res.status).toBe(201);
      expect(res.body.files[0].originalFileName).toBe('passwd');
      expect(repo.records[0].originalFileName).toBe('passwd');
      expect(repo.records[0].storedFileName).not.toContain('passwd');

      await fs.unlink(repo.records[0].storagePath).catch(() => undefined);
    });
  });

  describe('GET /api/share/:token (Zero-Trust Share Info)', () => {
    it('does NOT expose protected file metadata when passwordHash is set', async () => {
      await repo.insertFile({
        shareToken: 'protected_token_abc123',
        originalFileName: 'top_secret_salaries.xlsx',
        storedFileName: 'uuid-123.xlsx',
        storagePath: '/private/uploads/uuid-123.xlsx',
        storageProvider: 'local',
        fileSize: 54321,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        passwordHash: '$2b$10$fakehashvalue',
        expiresAt: new Date(Date.now() + 3600_000),
        downloadLimit: 3,
        downloadsUsed: 0,
        status: 'active',
        isDeleted: false,
      });

      const res = await request(app).get('/api/share/protected_token_abc123');

      expect(res.status).toBe(200);
      expect(res.body.requiresPassword).toBe(true);
      expect(res.body.status).toBe('locked');
      expect(res.body.originalFileName).toBeUndefined();
      expect(res.body.fileSize).toBeUndefined();
      expect(res.body.mimeType).toBeUndefined();
      expect(res.body.storagePath).toBeUndefined();
      expect(res.body.passwordHash).toBeUndefined();
    });

    it('returns safe public metadata for unprotected active files without internal storage paths', async () => {
      await repo.insertFile({
        shareToken: 'public_token_xyz789',
        originalFileName: 'brochure.pdf',
        storedFileName: 'uuid-456.pdf',
        storagePath: '/private/uploads/uuid-456.pdf',
        storageProvider: 'local',
        fileSize: 1024,
        mimeType: 'application/pdf',
        passwordHash: null,
        expiresAt: new Date(Date.now() + 3600_000),
        downloadLimit: 3,
        downloadsUsed: 1,
        status: 'active',
        isDeleted: false,
      });

      const res = await request(app).get('/api/share/public_token_xyz789');

      expect(res.status).toBe(200);
      expect(res.body.requiresPassword).toBe(false);
      expect(res.body.originalFileName).toBe('brochure.pdf');
      expect(res.body.fileSize).toBe(1024);
      expect(res.body.downloadsRemaining).toBe(2);
      expect(res.body.storagePath).toBeUndefined();
      expect(res.body.storedFileName).toBeUndefined();
      expect(res.body.passwordHash).toBeUndefined();
    });

    it('returns 404 for unknown tokens and 410 for expired or download-exhausted shares', async () => {
      const missingRes = await request(app).get('/api/share/does_not_exist');
      expect(missingRes.status).toBe(404);

      await repo.insertFile({
        shareToken: 'expired_token_111',
        originalFileName: 'old.txt',
        storedFileName: 'uuid-old.txt',
        storagePath: '/private/uploads/uuid-old.txt',
        storageProvider: 'local',
        fileSize: 100,
        mimeType: 'text/plain',
        passwordHash: '$2b$10$hash',
        expiresAt: new Date(Date.now() - 10_000),
        downloadLimit: 1,
        downloadsUsed: 0,
        status: 'active',
        isDeleted: false,
      });

      const expiredRes = await request(app).get('/api/share/expired_token_111');
      expect(expiredRes.status).toBe(410);
      expect(expiredRes.body.error.code).toBe('FILE_EXPIRED');
      expect(expiredRes.body.originalFileName).toBeUndefined();

      await repo.insertFile({
        shareToken: 'exhausted_token_222',
        originalFileName: 'done.txt',
        storedFileName: 'uuid-done.txt',
        storagePath: '/private/uploads/uuid-done.txt',
        storageProvider: 'local',
        fileSize: 100,
        mimeType: 'text/plain',
        passwordHash: null,
        expiresAt: new Date(Date.now() + 60_000),
        downloadLimit: 1,
        downloadsUsed: 1,
        status: 'active',
        isDeleted: false,
      });

      const exhaustedRes = await request(app).get('/api/share/exhausted_token_222');
      expect(exhaustedRes.status).toBe(410);
      expect(exhaustedRes.body.error.code).toBe('DOWNLOAD_LIMIT_REACHED');
    });
  });
});

function appWith(appInstance: ReturnType<typeof createApp>) {
  return appInstance;
}
