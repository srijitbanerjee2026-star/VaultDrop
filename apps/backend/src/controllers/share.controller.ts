import type { NextFunction, Request, Response } from 'express';
import { isExpired } from '../security/expiry.js';
import { validateShareToken } from '../security/token.js';
import { defaultFileRepository, type FileRepository } from '../services/file.repository.js';
import { BadRequestError, GoneError, NotFoundError } from '../utils/errors.js';

/**
 * Zero-Trust Share Info Controller (`GET /api/share/:token`).
 *
 * Security rule: NEVER expose protected file metadata (originalFileName, fileSize,
 * mimeType, expiresAt, download limits, or download URLs) when `passwordHash` is present
 * before Member 2's password verification flow authorizes the receiver.
 * Never expose `storagePath`, `storedFileName`, or `passwordHash` under any circumstances.
 */
export function createShareController(fileRepository: FileRepository = defaultFileRepository) {
  return async function getShareInfoHandler(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const tokenValidation = validateShareToken(req.params.token);
      if (!tokenValidation.success) {
        throw new BadRequestError(tokenValidation.error, 'INVALID_SHARE_TOKEN');
      }

      const record = await fileRepository.findByShareToken(tokenValidation.data);

      if (!record || record.isDeleted || record.status === 'deleted') {
        throw new NotFoundError('Shared file not found or no longer available', 'FILE_NOT_FOUND');
      }

      if (isExpired(record.expiresAt)) {
        throw new GoneError('This share link has expired', 'FILE_EXPIRED');
      }

      if (record.downloadsUsed >= record.downloadLimit || record.status === 'expired') {
        throw new GoneError(
          'This file has reached its maximum download limit',
          'DOWNLOAD_LIMIT_REACHED'
        );
      }

      // Password-protected shares must NOT leak file metadata before Member 2 authorization
      if (record.passwordHash) {
        res.status(200).json({
          success: true,
          shareToken: record.shareToken,
          requiresPassword: true,
          status: 'locked',
          message:
            'Password verification required before accessing file metadata or downloading.',
        });
        return;
      }

      const downloadsRemaining = Math.max(0, record.downloadLimit - record.downloadsUsed);

      res.status(200).json({
        success: true,
        shareToken: record.shareToken,
        requiresPassword: false,
        status: 'active',
        originalFileName: record.originalFileName,
        fileSize: record.fileSize,
        mimeType: record.mimeType,
        expiresAt: record.expiresAt.toISOString(),
        downloadLimit: record.downloadLimit,
        downloadsRemaining,
      });
    } catch (error) {
      next(error);
    }
  };
}
