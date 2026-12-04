import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { EXPIRY_PRESETS, type AppConfig } from './config.js';
import type { Database } from './db/client.js';
import { cors, errorHandler, notFoundHandler, securityHeaders } from './middleware/http.js';
import { createFilesRouter, type RateLimits } from './routes/files.js';
import { FileRepository } from './services/fileRepository.js';
import type { LocalStorage } from './storage/localStorage.js';

export interface AppDeps {
  config: AppConfig;
  db: Database;
  storage: LocalStorage;
  onRevoked?: () => void;
  limits?: Partial<RateLimits>;
}

export function createApp(deps: AppDeps) {
  const { config } = deps;
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(securityHeaders);
  if (config.corsOrigins.length) app.use('/api', cors(config.corsOrigins));
  app.use('/api', express.json({ limit: '16kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok', service: 'vaultdrop-api', timestamp: new Date().toISOString() });
  });

  // Public upload constraints so the UI never hard-codes them (the server still enforces every one).
  app.get('/api/config', (_req: Request, res: Response) => {
    res.json({
      maxFileSizeBytes: config.maxFileSizeBytes,
      maxDownloadsLimit: config.maxDownloadsLimit,
      expiryOptions: Object.keys(EXPIRY_PRESETS),
      blockedExtensions: [...config.blockedExtensions].sort(),
    });
  });

  app.use(
    '/api',
    createFilesRouter({
      config,
      repo: new FileRepository(deps.db),
      storage: deps.storage,
      onRevoked: deps.onRevoked,
      limits: deps.limits,
    }),
  );
  app.use('/api', notFoundHandler);

  // Production: serve the built frontend from the same origin (no CORS needed) with SPA fallback.
  if (config.staticDir && fs.existsSync(path.join(config.staticDir, 'index.html'))) {
    const indexHtml = path.join(config.staticDir, 'index.html');
    app.use(express.static(config.staticDir, { index: false, maxAge: '1h' }));
    app.get('*', (_req, res) => res.sendFile(indexHtml));
  } else if (config.nodeEnv === 'development') {
    // Point people who open the API port in a browser to the dev UI instead of a bare 404.
    app.get('/', (_req, res) => {
      res
        .type('text/plain')
        .send('VaultDrop API is running.\n\nOpen the app at http://localhost:3000 (start it with: npm run dev:frontend)\n');
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
