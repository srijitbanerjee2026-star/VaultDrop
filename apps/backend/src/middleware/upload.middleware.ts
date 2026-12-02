import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { env } from '../config/env.js';
import {
  defaultStorageService,
  LocalStorageService,
  type StorageService,
} from '../services/storage.service.js';
import type { UploadedFileInput } from '../services/upload.service.js';
import { BadRequestError, PayloadTooLargeError } from '../utils/errors.js';

/**
 * Extracts normalized uploaded file descriptors from Multer's `req.files`.
 */
export function extractUploadedFiles(req: Request): UploadedFileInput[] {
  const filesMap = req.files as Record<string, Express.Multer.File[]> | undefined;
  if (!filesMap) return [];

  const collected: Express.Multer.File[] = [
    ...(Array.isArray(filesMap.files) ? filesMap.files : []),
    ...(Array.isArray(filesMap.file) ? filesMap.file : []),
  ];

  return collected.map((file) => ({
    originalName: file.originalname,
    storedFileName: file.filename,
    storagePath: file.path,
    fileSize: file.size,
    mimeType: file.mimetype || 'application/octet-stream',
  }));
}

export function createMultipartUploadMiddleware(
  storageService: StorageService = defaultStorageService
) {
  const uploadDir =
    storageService instanceof LocalStorageService
      ? storageService.getUploadDirectory()
      : env.UPLOAD_DIR;

  const storage = multer.diskStorage({
    destination(_req, _file, callback) {
      try {
        storageService.ensureReadySync();
        callback(null, uploadDir);
      } catch (error) {
        callback(error as Error, '');
      }
    },
    filename(_req, file, callback) {
      try {
        // Never use raw user-supplied filename on disk
        const storedFileName = storageService.generateStoredFileName(file.originalname);
        callback(null, storedFileName);
      } catch (error) {
        callback(error as Error, '');
      }
    },
  });

  const uploadInstance = multer({
    storage,
    limits: {
      fileSize: env.MAX_FILE_SIZE_BYTES,
      files: env.MAX_FILES_PER_UPLOAD,
    },
  });

  const multerFieldsMiddleware = uploadInstance.fields([
    { name: 'files', maxCount: env.MAX_FILES_PER_UPLOAD },
    { name: 'file', maxCount: env.MAX_FILES_PER_UPLOAD },
  ]);

  /**
   * Wraps Multer upload handling so any Multer errors clean up partial files
   * written during the request and forward safe structured AppErrors.
   */
  return function handleMultipartUpload(req: Request, res: Response, next: NextFunction): void {
    multerFieldsMiddleware(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }

      // Best-effort cleanup of any files written before Multer aborted
      const writtenFiles = extractUploadedFiles(req);
      void storageService
        .deleteFiles(writtenFiles.map((f) => f.storagePath))
        .catch(() => undefined);

      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          next(
            new PayloadTooLargeError(
              `Each uploaded file must not exceed ${env.MAX_FILE_SIZE_BYTES} bytes (100 MB).`,
              'FILE_TOO_LARGE'
            )
          );
          return;
        }

        if (err.code === 'LIMIT_FILE_COUNT') {
          next(
            new BadRequestError(
              `Too many files uploaded. Maximum allowed per request is ${env.MAX_FILES_PER_UPLOAD}.`,
              'TOO_MANY_FILES'
            )
          );
          return;
        }

        if (err.code === 'LIMIT_UNEXPECTED_FILE') {
          next(
            new BadRequestError(
              'Unexpected file field name. Use "file" or "files" for multipart file uploads.',
              'UNEXPECTED_FILE_FIELD'
            )
          );
          return;
        }

        next(new BadRequestError('Invalid multipart upload payload', 'UPLOAD_PARSE_ERROR'));
        return;
      }

      next(err);
    });
  };
}

export const handleMultipartUpload = createMultipartUploadMiddleware();
