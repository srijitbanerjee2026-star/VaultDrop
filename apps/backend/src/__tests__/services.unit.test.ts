import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FileRecord, NewFileRecord } from '../db/schema.js';
import { isUniqueShareTokenViolation, type FileRepository } from '../services/file.repository.js';
import { LocalStorageService } from '../services/storage.service.js';
import { UploadService } from '../services/upload.service.js';
import {
  buildShareUrl,
  generateShareToken,
  sanitizeOriginalFileName,
} from '../utils/generateToken.js';
import { computeExpiresAt, uploadMetadataSchema } from '../validators/upload.validator.js';

describe('Member 1 Unit Tests', () => {
  describe('Token & Filename Utilities', () => {
    it('generates high-entropy URL-safe unique tokens without collisions', () => {
      const tokens = new Set<string>();
      for (let i = 0; i < 500; i++) {
        const token = generateShareToken();
        expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
        tokens.add(token);
      }
      expect(tokens.size).toBe(500);
    });

    it('builds share URL using configurable frontend base URL', () => {
      expect(buildShareUrl('abc_123', 'https://vaultdrop.example.com/')).toBe(
        'https://vaultdrop.example.com/vault/abc_123'
      );
    });

    it('sanitizes path traversal attempts and control characters in original filenames', () => {
      expect(sanitizeOriginalFileName('../../etc/passwd')).toBe('passwd');
      expect(sanitizeOriginalFileName('..\\..\\Windows\\System32\\cmd.exe')).toBe('cmd.exe');
      expect(sanitizeOriginalFileName('...hidden\u0000file.txt')).toBe('hiddenfile.txt');
      expect(sanitizeOriginalFileName('...')).toBe('unnamed_file');
    });
  });

  describe('Upload Validator', () => {
    it('accepts valid expiry and downloadLimit options with optional password', () => {
      const parsed = uploadMetadataSchema.parse({
        expiry: '1h',
        downloadLimit: '3',
        password: 'StrongPassword1',
      });
      expect(parsed.expiry).toBe('1h');
      expect(parsed.downloadLimit).toBe(3);
      expect(parsed.password).toBe('StrongPassword1');
    });

    it('computes accurate future expiry timestamps', () => {
      const base = new Date('2026-01-01T00:00:00.000Z');
      expect(computeExpiresAt('10m', base).toISOString()).toBe('2026-01-01T00:10:00.000Z');
      expect(computeExpiresAt('1h', base).toISOString()).toBe('2026-01-01T01:00:00.000Z');
      expect(computeExpiresAt('24h', base).toISOString()).toBe('2026-01-02T00:00:00.000Z');
    });

    it('rejects whitespace-only, too-short, or >72-byte passwords', () => {
      expect(
        uploadMetadataSchema.safeParse({ expiry: '10m', downloadLimit: 1, password: '   ' }).success
      ).toBe(false);
      expect(
        uploadMetadataSchema.safeParse({ expiry: '10m', downloadLimit: 1, password: 'ab' }).success
      ).toBe(false);
      expect(
        uploadMetadataSchema.safeParse({
          expiry: '10m',
          downloadLimit: 1,
          password: 'a'.repeat(73),
        }).success
      ).toBe(false);
    });
  });

  describe('LocalStorageService', () => {
    let tempDir: string;
    let storage: LocalStorageService;

    beforeAll(async () => {
      tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vaultdrop-storage-'));
      storage = new LocalStorageService(tempDir);
      await storage.ensureReady();
    });

    afterAll(async () => {
      await fs.rm(tempDir, { recursive: true, force: true });
    });

    it('generates UUID filenames ignoring original filename stem', () => {
      const generated = storage.generateStoredFileName('../../my-secret-report.PDF');
      expect(generated).toMatch(/^[0-9a-f-]{36}\.pdf$/);
      expect(generated).not.toContain('secret');
    });

    it('blocks path traversal attempts in resolveSafeStoragePath and deleteFile', async () => {
      expect(() => storage.resolveSafeStoragePath('../outside.txt')).toThrow();
      expect(() => storage.resolveSafeStoragePath('sub/file.txt')).toThrow();
      expect(() => storage.resolveSafeStoragePath('..')).toThrow();
      await expect(storage.deleteFile(path.resolve(tempDir, '..', 'outside.txt'))).resolves.toBe(
        false
      );
    });
  });

  describe('Token Collision Retry & Disk Cleanup on Failure', () => {
    it('retries when PostgreSQL reports unique share_token violation (23505)', async () => {
      const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vaultdrop-retry-'));
      const storage = new LocalStorageService(tempDir);
      const fakeFile = path.join(tempDir, 'uuid-1.txt');
      await fs.writeFile(fakeFile, 'hello');

      let attempts = 0;
      const mockRepo: FileRepository = {
        async insertFile(record: NewFileRecord): Promise<FileRecord> {
          attempts += 1;
          if (attempts === 1) {
            throw Object.assign(new Error('duplicate share_token'), {
              code: '23505',
              constraint_name: 'files_share_token_unique',
            });
          }
          const now = new Date();
          return {
            id: '00000000-0000-0000-0000-000000000001',
            uploadGroupId: record.uploadGroupId ?? null,
            shareToken: record.shareToken,
            originalFileName: record.originalFileName,
            storedFileName: record.storedFileName,
            storagePath: record.storagePath,
            storageProvider: 'local',
            fileSize: record.fileSize,
            mimeType: record.mimeType,
            passwordHash: null,
            expiresAt: record.expiresAt,
            downloadLimit: record.downloadLimit,
            downloadsUsed: 0,
            status: 'active',
            isDeleted: false,
            createdAt: now,
            updatedAt: now,
          };
        },
        async findByShareToken() {
          return null;
        },
        async findByUploadGroupId() {
          return [];
        },
        async deleteByIds() {},
      };

      const tokenMock = vi
        .fn<() => string>()
        .mockReturnValueOnce('colliding_token')
        .mockReturnValueOnce('fresh_unique_token');

      const service = new UploadService({
        fileRepository: mockRepo,
        storageService: storage,
        tokenGenerator: tokenMock,
      });

      const result = await service.handleUpload({
        files: [
          {
            originalName: 'hello.txt',
            storedFileName: 'uuid-1.txt',
            storagePath: fakeFile,
            fileSize: 5,
            mimeType: 'text/plain',
          },
        ],
        expiry: '10m',
        downloadLimit: '1',
      });

      expect(attempts).toBe(2);
      expect(result.files[0].shareToken).toBe('fresh_unique_token');
      expect(await storage.fileExists(fakeFile)).toBe(true);

      await fs.rm(tempDir, { recursive: true, force: true });
    });

    it('deletes written disk file when DB persistence fails', async () => {
      const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vaultdrop-fail-'));
      const storage = new LocalStorageService(tempDir);
      const fakeFile = path.join(tempDir, 'uuid-fail.txt');
      await fs.writeFile(fakeFile, 'hello');

      const failingRepo: FileRepository = {
        async insertFile() {
          throw new Error('DB offline');
        },
        async findByShareToken() {
          return null;
        },
        async findByUploadGroupId() {
          return [];
        },
        async deleteByIds() {},
      };

      const service = new UploadService({
        fileRepository: failingRepo,
        storageService: storage,
      });

      await expect(
        service.handleUpload({
          files: [
            {
              originalName: 'fail.txt',
              storedFileName: 'uuid-fail.txt',
              storagePath: fakeFile,
              fileSize: 5,
              mimeType: 'text/plain',
            },
          ],
          expiry: '1h',
          downloadLimit: '1',
        })
      ).rejects.toThrow('Failed to store file metadata in database');

      // Disk file must have been cleaned up (zero orphaned files)
      expect(await storage.fileExists(fakeFile)).toBe(false);

      await fs.rm(tempDir, { recursive: true, force: true });
    });

    it('correctly identifies PostgreSQL 23505 share_token constraint violations', () => {
      expect(
        isUniqueShareTokenViolation({ code: '23505', constraint_name: 'files_share_token_unique' })
      ).toBe(true);
      expect(
        isUniqueShareTokenViolation({ cause: { code: '23505', constraint_name: 'share_token_idx' } })
      ).toBe(true);
      expect(isUniqueShareTokenViolation({ code: '23503' })).toBe(false);
    });
  });
});
