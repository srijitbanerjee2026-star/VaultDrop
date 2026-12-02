import { Router, type Request, type Response } from 'express';
import { env } from '../config/env.js';

export function createHealthRouter(): Router {
  const router = Router();

  router.get('/', (_req: Request, res: Response) => {
    res.status(200).json({
      status: 'ok',
      service: 'vaultdrop-api',
      timestamp: new Date().toISOString(),
      storageProvider: env.STORAGE_PROVIDER,
      databaseConfigured: Boolean(env.DATABASE_URL),
    });
  });

  return router;
}
