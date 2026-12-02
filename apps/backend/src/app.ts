import express, { type Express } from 'express';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import {
  createCorsMiddleware,
  securityHeadersMiddleware,
} from './middleware/security.middleware.js';
import { createHealthRouter } from './routes/health.routes.js';
import { createShareRouter } from './routes/share.routes.js';
import { createUploadRouter } from './routes/upload.routes.js';
import type { FileRepository } from './services/file.repository.js';
import type { StorageService } from './services/storage.service.js';
import type { UploadService } from './services/upload.service.js';

export interface AppDependencies {
  uploadService?: UploadService;
  fileRepository?: FileRepository;
  storageService?: StorageService;
}

export function createApp(deps: AppDependencies = {}): Express {
  const app = express();

  app.disable('x-powered-by');

  // Security headers & CORS
  app.use(securityHeadersMiddleware);
  app.use(createCorsMiddleware());

  // Parse JSON request bodies
  app.use(express.json({ limit: '1mb' }));

  // Note: Local uploads directory is NEVER exposed via express.static()

  // API Routes
  app.use('/api/health', createHealthRouter());
  app.use('/api/upload', createUploadRouter(deps.uploadService, deps.storageService));
  app.use('/api/share', createShareRouter(deps.fileRepository));

  // Member 2 Integration Point:
  // Mount download & unlock routes here (e.g. app.use('/api/share', createDownloadRouter(...)))

  // 404 Not Found & Centralized Error Handler
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();
export default app;
