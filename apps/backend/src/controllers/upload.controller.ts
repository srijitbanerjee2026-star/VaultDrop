import type { NextFunction, Request, Response } from 'express';
import { extractUploadedFiles } from '../middleware/upload.middleware.js';
import { defaultUploadService, type UploadService } from '../services/upload.service.js';

export function createUploadController(uploadService: UploadService = defaultUploadService) {
  return async function uploadFilesHandler(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const files = extractUploadedFiles(req);
      const body = (req.body ?? {}) as Record<string, unknown>;

      const result = await uploadService.handleUpload({
        files,
        expiry: body.expiry,
        downloadLimit: body.downloadLimit,
        password: body.password,
      });

      const firstFile = result.files[0];

      res.status(201).json({
        success: true,
        message:
          result.files.length === 1
            ? 'File uploaded successfully'
            : `${result.files.length} files uploaded successfully`,
        uploadGroupId: result.uploadGroupId,
        files: result.files,
        // Convenience top-level fields when a single file is uploaded (matches frontend UploadResponse)
        ...(result.files.length === 1 && firstFile
          ? {
              shareToken: firstFile.shareToken,
              shareUrl: firstFile.shareUrl,
              expiresAt: firstFile.expiresAt,
              maxDownloads: firstFile.downloadLimit,
              hasPassword: firstFile.hasPassword,
            }
          : {}),
      });
    } catch (error) {
      next(error);
    }
  };
}
