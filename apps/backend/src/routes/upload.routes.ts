import { Router } from 'express';
import { createUploadController } from '../controllers/upload.controller.js';
import { createMultipartUploadMiddleware } from '../middleware/upload.middleware.js';
import type { StorageService } from '../services/storage.service.js';
import type { UploadService } from '../services/upload.service.js';

export function createUploadRouter(
  uploadService?: UploadService,
  storageService?: StorageService
): Router {
  const router = Router();
  const multipartUpload = createMultipartUploadMiddleware(storageService);
  const uploadHandler = createUploadController(uploadService);

  router.post('/', multipartUpload, uploadHandler);

  return router;
}
