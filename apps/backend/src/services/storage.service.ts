import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';

export type StorageProviderType = 'local' | 'supabase' | 's3';

/**
 * Storage abstraction interface.
 * Initial implementation uses the local filesystem (`LocalStorageService`).
 * Future implementations (`SupabaseStorageService`, `S3StorageService`) can implement
 * this interface without rewriting routes, controllers, or upload business logic.
 */
export interface StorageService {
  readonly provider: StorageProviderType;
  ensureReady(): Promise<void>;
  ensureReadySync(): void;
  generateStoredFileName(originalFileName: string): string;
  resolveSafeStoragePath(storedFileName: string): string;
  deleteFile(storagePathOrName: string): Promise<boolean>;
  deleteFiles(storagePathsOrNames: string[]): Promise<void>;
  fileExists(storagePathOrName: string): Promise<boolean>;
}

const SAFE_EXTENSION_REGEX = /^\.[a-zA-Z0-9]{1,10}$/;

export class LocalStorageService implements StorageService {
  public readonly provider: StorageProviderType = 'local';
  private readonly uploadDir: string;

  constructor(uploadDir: string = env.UPLOAD_DIR) {
    this.uploadDir = path.resolve(uploadDir);
  }

  public getUploadDirectory(): string {
    return this.uploadDir;
  }

  public async ensureReady(): Promise<void> {
    await fs.mkdir(this.uploadDir, { recursive: true });
  }

  public ensureReadySync(): void {
    fsSync.mkdirSync(this.uploadDir, { recursive: true });
  }

  /**
   * Generates a unique, unpredictable stored filename using crypto.randomUUID().
   * Only retains a strictly validated alphanumeric extension for MIME/tooling clarity;
   * never uses the user-provided filename stem.
   */
  public generateStoredFileName(originalFileName: string): string {
    const rawExt = path.extname(originalFileName || '').toLowerCase();
    const safeExt = SAFE_EXTENSION_REGEX.test(rawExt) ? rawExt : '';
    return `${crypto.randomUUID()}${safeExt}`;
  }

  /**
   * Resolves a stored filename to an absolute path strictly inside `uploadDir`.
   * Throws an error if any path traversal attempt is detected.
   */
  public resolveSafeStoragePath(storedFileName: string): string {
    if (!storedFileName || storedFileName.includes('\0')) {
      throw new Error('Invalid stored filename');
    }

    // Reject path separators or relative parent traversal
    if (
      storedFileName.includes('/') ||
      storedFileName.includes('\\') ||
      storedFileName === '.' ||
      storedFileName === '..'
    ) {
      throw new Error('Path traversal attempt rejected');
    }

    const resolvedPath = path.resolve(this.uploadDir, storedFileName);
    const rootWithSep = this.uploadDir.endsWith(path.sep)
      ? this.uploadDir
      : `${this.uploadDir}${path.sep}`;

    if (!resolvedPath.startsWith(rootWithSep)) {
      throw new Error('Resolved storage path escapes upload directory');
    }

    return resolvedPath;
  }

  /**
   * Resolves either a safe basename or an existing path inside `uploadDir`.
   */
  private resolveControlledTarget(storagePathOrName: string): string {
    const candidate = path.isAbsolute(storagePathOrName)
      ? path.resolve(storagePathOrName)
      : path.resolve(this.uploadDir, storagePathOrName);

    const rootWithSep = this.uploadDir.endsWith(path.sep)
      ? this.uploadDir
      : `${this.uploadDir}${path.sep}`;

    if (!candidate.startsWith(rootWithSep)) {
      throw new Error('Refusing filesystem operation outside upload directory');
    }

    return candidate;
  }

  public async deleteFile(storagePathOrName: string): Promise<boolean> {
    try {
      const targetPath = this.resolveControlledTarget(storagePathOrName);
      await fs.unlink(targetPath);
      return true;
    } catch (error: unknown) {
      const nodeErr = error as NodeJS.ErrnoException;
      if (nodeErr?.code === 'ENOENT') {
        return true;
      }
      console.error('[StorageService] Failed to delete file:', nodeErr?.message || 'Unknown error');
      return false;
    }
  }

  public async deleteFiles(storagePathsOrNames: string[]): Promise<void> {
    await Promise.all(storagePathsOrNames.map((item) => this.deleteFile(item)));
  }

  public async fileExists(storagePathOrName: string): Promise<boolean> {
    try {
      const targetPath = this.resolveControlledTarget(storagePathOrName);
      await fs.access(targetPath);
      return true;
    } catch {
      return false;
    }
  }
}

export const defaultStorageService = new LocalStorageService();
