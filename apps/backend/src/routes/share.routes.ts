import { Router } from 'express';
import { createShareController } from '../controllers/share.controller.js';
import type { FileRepository } from '../services/file.repository.js';

export function createShareRouter(fileRepository?: FileRepository): Router {
  const router = Router();
  const getShareInfoHandler = createShareController(fileRepository);

  router.get('/:token', getShareInfoHandler);

  return router;
}
