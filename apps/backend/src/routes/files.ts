import crypto from 'node:crypto';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { EXPIRY_PRESETS, type AppConfig, type ExpiryPreset } from '../config.js';
import type { FileRow } from '../db/schema.js';
import { AppError, errors } from '../lib/errors.js';
import { contentDisposition, extensionOf, sanitizeFileName, sanitizeMimeType } from '../lib/filename.js';
import { RateLimiter } from '../middleware/rateLimit.js';
import { evaluateDownloadAccess, evaluateFileState, type DenyReason } from '../security/accessControl.js';
import { checkPasswordPolicy, hashPassword } from '../security/password.js';
import { createDownloadTicket, verifyDownloadTicket } from '../security/ticket.js';
import { generateManageToken, generateShareToken, hashManageToken, isTokenShaped, verifyManageToken } from '../security/token.js';
import type { FileRepository } from '../services/fileRepository.js';
import type { FileStorage } from '../storage/types.js';

export interface FilesRouterDeps {
  config: AppConfig;
  repo: FileRepository;
  storage: FileStorage;
  /** Called after a revoke so the file can be removed promptly instead of waiting for the next cron tick. */
  onRevoked?: () => void;
  limits?: Partial<RateLimits>;
}

export interface RateLimits {
  uploadsPerHour: number;
  accessPerIpPer15m: number;
  failedPasswordsPerShareAndIpPer15m: number;
  failedPasswordsPerSharePerHour: number;
  downloadsPerIpPer15m: number;
}
const DEFAULT_LIMITS: RateLimits = {
  uploadsPerHour: 30,
  accessPerIpPer15m: 60,
  failedPasswordsPerShareAndIpPer15m: 5,
  failedPasswordsPerSharePerHour: 25,
  downloadsPerIpPer15m: 60,
};

const denyToError: Record<DenyReason, () => AppError> = {
  NOT_FOUND: () => errors.notFound(),
  EXPIRED: errors.expired,
  REVOKED: errors.revoked,
  LIMIT_EXHAUSTED: errors.exhausted,
  PASSWORD_REQUIRED: errors.passwordRequired,
  INVALID_PASSWORD: errors.invalidPassword,
};

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;
const wrap = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res, next).catch(next);
};

const uploadFieldsSchema = (maxDownloadsLimit: number) =>
  z.object({
    expiry: z.enum(Object.keys(EXPIRY_PRESETS) as [ExpiryPreset, ...ExpiryPreset[]], {
      error: `expiry must be one of: ${Object.keys(EXPIRY_PRESETS).join(', ')}`,
    }),
    maxDownloads: z.coerce
      .number({ error: 'maxDownloads must be a number' })
      .int('maxDownloads must be a whole number')
      .min(1, 'maxDownloads must be at least 1')
      .max(maxDownloadsLimit, `maxDownloads must be at most ${maxDownloadsLimit}`),
    password: z
      .string()
      .optional()
      .transform((v) => (v === '' ? undefined : v)),
    fileName: z.string().max(1024).optional(),
  });

const accessBodySchema = z.object({ password: z.string().max(1024).optional() }).strict();
const uuidSchema = z.uuid();

/** Public metadata. File name/size are withheld for password-protected shares until the password is verified. */
function publicView(row: FileRow) {
  const isProtected = row.passwordHash !== null;
  return {
    requiresPassword: isProtected,
    expiresAt: row.expiresAt.toISOString(),
    maxDownloads: row.maxDownloads,
    downloadsRemaining: Math.max(0, row.maxDownloads - row.downloadCount),
    ...(isProtected ? {} : { fileName: row.originalName, sizeBytes: row.sizeBytes, mimeType: row.mimeType }),
  };
}

function ownerView(row: FileRow) {
  const state = evaluateFileState(row);
  return {
    id: row.id,
    shareToken: row.shareToken,
    fileName: row.originalName,
    sizeBytes: row.sizeBytes,
    mimeType: row.mimeType,
    hasPassword: row.passwordHash !== null,
    maxDownloads: row.maxDownloads,
    downloadCount: row.downloadCount,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    state: state.allowed ? 'ACTIVE' : state.reason,
  };
}

export function createFilesRouter(deps: FilesRouterDeps): Router {
  const { config, repo, storage } = deps;
  const limits = { ...DEFAULT_LIMITS, ...deps.limits };
  const router = Router();

  const uploadLimiter = new RateLimiter(limits.uploadsPerHour, 60 * 60 * 1000);
  const accessLimiter = new RateLimiter(limits.accessPerIpPer15m, 15 * 60 * 1000);
  const failedPerShareIp = new RateLimiter(limits.failedPasswordsPerShareAndIpPer15m, 15 * 60 * 1000);
  const failedPerShare = new RateLimiter(limits.failedPasswordsPerSharePerHour, 60 * 60 * 1000);
  const downloadLimiter = new RateLimiter(limits.downloadsPerIpPer15m, 15 * 60 * 1000);

  // ---------- upload ----------
  const tmpFilesKey = Symbol('vaultTmpFiles');
  type TrackedReq = Request & { [tmpFilesKey]?: string[] };

  const upload = multer({
    // Browsers send raw UTF-8 file names in multipart headers; multer's default is latin1.
    defParamCharset: 'utf8',
    storage: multer.diskStorage({
      destination: storage.tmpDir,
      filename: (req, _file, cb) => {
        const name = `${crypto.randomUUID()}.part`;
        ((req as TrackedReq)[tmpFilesKey] ??= []).push(path.join(storage.tmpDir, name));
        cb(null, name);
      },
    }),
    limits: { fileSize: config.maxFileSizeBytes, files: 1, fields: 8, fieldSize: 4096, parts: 10, headerPairs: 50 },
    fileFilter: (req, file, cb) => {
      const name = sanitizeFileName(typeof req.body?.fileName === 'string' ? req.body.fileName : file.originalname);
      const ext = extensionOf(name);
      if (ext && config.blockedExtensions.has(ext)) {
        cb(new AppError(415, 'FILE_TYPE_NOT_ALLOWED', `Files of type .${ext} cannot be shared.`));
        return;
      }
      cb(null, true);
    },
  });

  /** Remove any partial temp files if the request fails or the client disconnects mid-upload. */
  const removeTmpFiles = async (req: TrackedReq) => {
    const list = req[tmpFilesKey] ?? [];
    req[tmpFilesKey] = [];
    await Promise.all(list.map((p) => storage.removeTmp(p).catch(() => false)));
  };

  router.post(
    '/files',
    uploadLimiter.middleware(),
    (req, res, next) => {
      let finished = false;
      res.on('finish', () => (finished = true));
      res.on('close', () => {
        if (!finished) void removeTmpFiles(req as TrackedReq);
      });
      upload.single('file')(req, res, (err?: unknown) => {
        if (err) {
          void removeTmpFiles(req as TrackedReq);
          return next(err);
        }
        next();
      });
    },
    wrap(async (req, res) => {
      const tracked = req as TrackedReq;
      try {
        const file = req.file;
        if (!file) throw errors.badRequest('Attach a file in the "file" field.', 'FILE_REQUIRED');
        if (file.size === 0) throw errors.badRequest('The file is empty.', 'EMPTY_FILE');

        const parsed = uploadFieldsSchema(config.maxDownloadsLimit).safeParse(req.body ?? {});
        if (!parsed.success) throw errors.badRequest(parsed.error.issues[0]?.message ?? 'Invalid upload options');
        const { expiry, maxDownloads, password, fileName } = parsed.data;

        if (password !== undefined) {
          const problem = checkPasswordPolicy(password);
          if (problem) throw errors.badRequest(problem, 'INVALID_PASSWORD_POLICY');
        }

        const originalName = sanitizeFileName(fileName ?? file.originalname);
        // Re-check here too: the fileFilter only sees fields that arrived before the file part.
        const ext = extensionOf(originalName);
        if (ext && config.blockedExtensions.has(ext)) {
          throw new AppError(415, 'FILE_TYPE_NOT_ALLOWED', `Files of type .${ext} cannot be shared.`);
        }
        const passwordHash = password ? await hashPassword(password) : null;
        const shareToken = generateShareToken();
        const manageToken = generateManageToken();
        const storageKey = storage.newKey();
        const expiresAt = new Date(Date.now() + EXPIRY_PRESETS[expiry] * 1000);

        await storage.commit(file.path, storageKey);
        tracked[tmpFilesKey] = [];
        let row: FileRow;
        try {
          row = await repo.insert({
            shareToken,
            manageTokenHash: hashManageToken(manageToken),
            originalName,
            mimeType: sanitizeMimeType(file.mimetype),
            sizeBytes: file.size,
            storageKey,
            passwordHash,
            maxDownloads,
            expiresAt,
          });
        } catch (err) {
          await storage.remove(storageKey);
          throw err;
        }

        res.status(201).json({
          id: row.id,
          shareToken,
          manageToken,
          fileName: row.originalName,
          sizeBytes: row.sizeBytes,
          expiresAt: row.expiresAt.toISOString(),
          maxDownloads: row.maxDownloads,
          hasPassword: passwordHash !== null,
        });
      } finally {
        await removeTmpFiles(tracked);
      }
    }),
  );

  // ---------- recipient: metadata ----------
  const loadShare = async (token: string): Promise<FileRow> => {
    if (!isTokenShaped(token)) throw errors.notFound();
    const row = await repo.findByShareToken(token);
    const state = evaluateFileState(row);
    if (!state.allowed) {
      if (row && state.reason === 'EXPIRED' && row.status === 'active') await repo.markExpired(row.id);
      throw denyToError[state.reason]();
    }
    return row!;
  };

  router.get(
    '/files/:token',
    accessLimiter.middleware(),
    wrap(async (req, res) => {
      const row = await loadShare(String(req.params.token));
      res.json(publicView(row));
    }),
  );

  // ---------- recipient: verify password, obtain short-lived download ticket ----------
  router.post(
    '/files/:token/access',
    accessLimiter.middleware(),
    wrap(async (req, res) => {
      const token = String(req.params.token);
      const ip = req.ip ?? 'unknown';
      const pairKey = `${token}|${ip}`;
      const wait = Math.max(failedPerShareIp.blockedFor(pairKey), failedPerShare.blockedFor(token));
      if (wait) throw errors.tooManyRequests(wait);

      const body = accessBodySchema.safeParse(req.body ?? {});
      if (!body.success) throw errors.badRequest('Invalid request body');

      const row = await loadShare(token);
      const decision = await evaluateDownloadAccess(row, body.data.password || undefined);
      if (!decision.allowed) {
        if (decision.reason === 'INVALID_PASSWORD') {
          failedPerShareIp.hit(pairKey);
          failedPerShare.hit(token);
        }
        throw denyToError[decision.reason]();
      }
      failedPerShareIp.reset(pairKey);

      res.json({
        downloadUrl: `/api/files/${token}/download?ticket=${encodeURIComponent(createDownloadTicket(config.downloadTicketSecret, token))}`,
        fileName: row.originalName,
        sizeBytes: row.sizeBytes,
        mimeType: row.mimeType,
        expiresAt: row.expiresAt.toISOString(),
        downloadsRemaining: Math.max(0, row.maxDownloads - row.downloadCount),
      });
    }),
  );

  // ---------- recipient: the download itself ----------
  router.get(
    '/files/:token/download',
    downloadLimiter.middleware(),
    wrap(async (req, res) => {
      const token = String(req.params.token);
      if (!isTokenShaped(token)) throw errors.notFound();
      if (!verifyDownloadTicket(config.downloadTicketSecret, token, req.query.ticket)) {
        throw new AppError(403, 'INVALID_TICKET', 'This download link has expired. Open the share link again to download.');
      }

      const row = await repo.reserveDownload(token, new Date());
      if (!row) {
        // No slot: explain why (expired, exhausted, revoked, gone).
        await loadShare(token);
        throw errors.exhausted();
      }

      let settled = false;
      const settle = async (success: boolean) => {
        if (settled) return;
        settled = true;
        try {
          await (success ? repo.completeDownload(row.id) : repo.refundDownload(row.id));
        } catch (err) {
          console.error('[download] Failed to settle download accounting:', (err as Error).message);
        }
      };

      const stored = await storage.openRead(row.storageKey).catch((err: Error) => {
        console.error(`[download] Could not open stored file for record ${row.id}: ${err.message}`);
        return null;
      });
      if (!stored) {
        await settle(false);
        console.error(`[download] Stored file missing for record ${row.id}`);
        throw errors.expired();
      }

      res.status(200);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(stored.size));
      res.setHeader('Content-Disposition', contentDisposition(row.originalName));
      res.setHeader('Accept-Ranges', 'none');

      try {
        await pipeline(stored.stream, res);
        // Every byte was handed to the socket. (A client that drops after this point still counts.)
        await settle(true);
      } catch {
        // Client disconnected or read failed mid-stream: the slot is returned.
        await settle(false);
        if (!res.destroyed) res.destroy();
      }
    }),
  );

  // ---------- sender: manage own share ----------
  const loadOwned = async (req: Request): Promise<FileRow> => {
    const id = uuidSchema.safeParse(req.params.id);
    const auth = req.headers.authorization ?? '';
    const presented = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!id.success || !isTokenShaped(presented)) throw errors.notFound('Share not found.');
    const row = await repo.findById(id.data);
    // Same response for "no such share" and "wrong token" so IDs cannot be probed.
    if (!row || !verifyManageToken(presented, row.manageTokenHash)) throw errors.notFound('Share not found.');
    return row;
  };

  router.get(
    '/manage/:id',
    accessLimiter.middleware(),
    wrap(async (req, res) => {
      res.json(ownerView(await loadOwned(req)));
    }),
  );

  router.delete(
    '/manage/:id',
    accessLimiter.middleware(),
    wrap(async (req, res) => {
      const row = await loadOwned(req);
      await repo.revoke(row.id);
      deps.onRevoked?.();
      res.status(204).end();
    }),
  );

  return router;
}
