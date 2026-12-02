import crypto from 'node:crypto';
import { env } from '../config/env.js';
import type { FileRecord } from '../db/schema.js';
import { hashPassword } from '../security/password.js';
import {
  BadRequestError,
  InternalServerError,
  PayloadTooLargeError,
} from '../utils/errors.js';
import {
  buildShareUrl,
  generateShareToken,
  sanitizeOriginalFileName,
} from '../utils/generateToken.js';
import {
  computeExpiresAt,
  uploadMetadataSchema,
  type ExpiryOption,
} from '../validators/upload.validator.js';
import {
  defaultFileRepository,
  isUniqueShareTokenViolation,
  type FileRepository,
} from './file.repository.js';
import {
  defaultStorageService,
  type StorageService,
} from './storage.service.js';

export interface UploadedFileInput {
  originalName: string;
  storedFileName: string;
  storagePath: string;
  fileSize: number;
  mimeType: string;
}

export interface UploadRequestInput {
  files: UploadedFileInput[];
  expiry: unknown;
  downloadLimit: unknown;
  password?: unknown;
}

export interface UploadedFilePublicSummary {
  id: string;
  shareToken: string;
  shareUrl: string;
  originalFileName: string;
  fileSize: number;
  mimeType: string;
  expiresAt: string;
  downloadLimit: number;
  hasPassword: boolean;
  createdAt: string;
}

export interface UploadServiceResult {
  uploadGroupId: string;
  files: UploadedFilePublicSummary[];
}

export interface UploadServiceDeps {
  fileRepository?: FileRepository;
  storageService?: StorageService;
  tokenGenerator?: () => string;
  passwordHasher?: (password: string) => Promise<string>;
  maxFileSizeBytes?: number;
  frontendUrl?: string;
}

const MAX_TOKEN_RETRIES = 5;

export class UploadService {
  private readonly fileRepository: FileRepository;
  private readonly storageService: StorageService;
  private readonly tokenGenerator: () => string;
  private readonly passwordHasher: (password: string) => Promise<string>;
  private readonly maxFileSizeBytes: number;
  private readonly frontendUrl: string;

  constructor(deps: UploadServiceDeps = {}) {
    this.fileRepository = deps.fileRepository ?? defaultFileRepository;
    this.storageService = deps.storageService ?? defaultStorageService;
    this.tokenGenerator = deps.tokenGenerator ?? (() => generateShareToken(24));
    this.passwordHasher = deps.passwordHasher ?? hashPassword;
    this.maxFileSizeBytes = deps.maxFileSizeBytes ?? env.MAX_FILE_SIZE_BYTES;
    this.frontendUrl = deps.frontendUrl ?? env.FRONTEND_URL;
  }

  private async cleanupDiskFiles(files: UploadedFileInput[]): Promise<void> {
    if (files.length === 0) return;
    await this.storageService.deleteFiles(files.map((f) => f.storagePath));
  }

  private async insertWithTokenRetry(
    file: UploadedFileInput,
    params: {
      uploadGroupId: string;
      passwordHash: string | null;
      expiresAt: Date;
      downloadLimit: number;
    }
  ): Promise<FileRecord> {
    let lastError: unknown;

    for (let attempt = 0; attempt < MAX_TOKEN_RETRIES; attempt++) {
      const shareToken = this.tokenGenerator();

      try {
        return await this.fileRepository.insertFile({
          uploadGroupId: params.uploadGroupId,
          shareToken,
          originalFileName: sanitizeOriginalFileName(file.originalName),
          storedFileName: file.storedFileName,
          storagePath: file.storagePath,
          storageProvider: this.storageService.provider,
          fileSize: file.fileSize,
          mimeType: file.mimeType || 'application/octet-stream',
          passwordHash: params.passwordHash,
          expiresAt: params.expiresAt,
          downloadLimit: params.downloadLimit,
          downloadsUsed: 0,
          status: 'active',
          isDeleted: false,
        });
      } catch (error) {
        lastError = error;
        if (isUniqueShareTokenViolation(error)) {
          continue;
        }
        throw error;
      }
    }

    throw new InternalServerError(
      'Failed to allocate a unique share token after multiple attempts',
      'TOKEN_GENERATION_FAILED'
    );
  }

  public async handleUpload(input: UploadRequestInput): Promise<UploadServiceResult> {
    const uploadedFiles = input.files;

    // 1. Validate at least one file was provided
    if (!uploadedFiles || uploadedFiles.length === 0) {
      throw new BadRequestError('At least one file must be uploaded', 'NO_FILES_PROVIDED');
    }

    // 2. Validate file sizes (empty files + per-file + combined 100 MB limit)
    let totalSizeBytes = 0;
    for (const file of uploadedFiles) {
      if (!Number.isFinite(file.fileSize) || file.fileSize <= 0) {
        await this.cleanupDiskFiles(uploadedFiles);
        throw new BadRequestError(
          `File "${sanitizeOriginalFileName(file.originalName)}" is empty. Empty files are not supported.`,
          'EMPTY_FILE_NOT_ALLOWED'
        );
      }

      if (file.fileSize > this.maxFileSizeBytes) {
        await this.cleanupDiskFiles(uploadedFiles);
        throw new PayloadTooLargeError(
          `File exceeds maximum allowed size of ${this.maxFileSizeBytes} bytes (100 MB).`,
          'FILE_TOO_LARGE'
        );
      }

      totalSizeBytes += file.fileSize;
    }

    if (totalSizeBytes > this.maxFileSizeBytes) {
      await this.cleanupDiskFiles(uploadedFiles);
      throw new PayloadTooLargeError(
        `Combined upload size (${totalSizeBytes} bytes) exceeds the 100 MB (${this.maxFileSizeBytes} bytes) total request limit.`,
        'TOTAL_UPLOAD_TOO_LARGE'
      );
    }

    // 3. Validate expiry, download limit, and optional password
    const parsed = uploadMetadataSchema.safeParse({
      expiry: input.expiry,
      downloadLimit: input.downloadLimit,
      password: input.password,
    });

    if (!parsed.success) {
      await this.cleanupDiskFiles(uploadedFiles);
      const issues = parsed.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      }));
      throw new BadRequestError(
        issues[0]?.message || 'Invalid upload metadata',
        'VALIDATION_ERROR',
        issues
      );
    }

    const { expiry, downloadLimit, password } = parsed.data;
    const expiresAt = computeExpiresAt(expiry as ExpiryOption);
    const uploadGroupId = crypto.randomUUID();

    // 4. Hash optional password using Member 2's shared password utility (never log plaintext)
    let passwordHash: string | null = null;
    if (password) {
      try {
        passwordHash = await this.passwordHasher(password);
      } catch {
        await this.cleanupDiskFiles(uploadedFiles);
        throw new InternalServerError('Failed to process password protection', 'PASSWORD_HASH_FAILED');
      }
    }

    // 5. Persist each file's metadata; roll back disk files and partial DB records on any failure
    const insertedRecords: FileRecord[] = [];
    try {
      for (const file of uploadedFiles) {
        const record = await this.insertWithTokenRetry(file, {
          uploadGroupId,
          passwordHash,
          expiresAt,
          downloadLimit,
        });
        insertedRecords.push(record);
      }
    } catch (error) {
      await this.cleanupDiskFiles(uploadedFiles);
      if (insertedRecords.length > 0) {
        await this.fileRepository
          .deleteByIds(insertedRecords.map((r) => r.id))
          .catch(() => undefined);
      }

      if (error instanceof InternalServerError) {
        throw error;
      }

      throw new InternalServerError(
        'Failed to store file metadata in database',
        'DATABASE_PERSISTENCE_FAILED'
      );
    }

    // 6. Return public summary (strictly omitting storagePath, storedFileName, and passwordHash)
    return {
      uploadGroupId,
      files: insertedRecords.map((record) => ({
        id: record.id,
        shareToken: record.shareToken,
        shareUrl: buildShareUrl(record.shareToken, this.frontendUrl),
        originalFileName: record.originalFileName,
        fileSize: record.fileSize,
        mimeType: record.mimeType,
        expiresAt: record.expiresAt.toISOString(),
        downloadLimit: record.downloadLimit,
        hasPassword: Boolean(record.passwordHash),
        createdAt: record.createdAt.toISOString(),
      })),
    };
  }
}

export const defaultUploadService = new UploadService();
