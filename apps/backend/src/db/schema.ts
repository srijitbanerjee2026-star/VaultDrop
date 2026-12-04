import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Lifecycle of a shared file:
 *   active   -> downloadable while not expired and under its download limit
 *   expired  -> expiry time passed (marked by cleanup or on access); file awaits deletion
 *   revoked  -> sender deleted the share; file awaits deletion
 *   deleting -> claimed by a cleanup run; the physical file is being removed
 *   deleted  -> physical file removed; row kept briefly as a tombstone so links report "expired"
 */
export const FILE_STATUSES = ['active', 'expired', 'revoked', 'deleting', 'deleted'] as const;
export type FileStatus = (typeof FILE_STATUSES)[number];

export const files = pgTable(
  'files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** 256-bit random, base64url. Public: appears in share URLs. */
    shareToken: text('share_token').notNull().unique(),
    /** SHA-256 of the sender's management token. The token itself is never stored. */
    manageTokenHash: text('manage_token_hash').notNull(),
    originalName: text('original_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    /** Opaque server-generated UUID file name inside UPLOAD_DIR. Never derived from user input. */
    storageKey: text('storage_key').notNull().unique(),
    /** bcrypt hash, or null when the share has no password. */
    passwordHash: text('password_hash'),
    maxDownloads: integer('max_downloads').notNull(),
    downloadCount: integer('download_count').notNull().default(0),
    /** Downloads currently streaming. Cleanup never removes a file while this is > 0 (unless stale). */
    activeDownloads: integer('active_downloads').notNull().default(0),
    lastDownloadStartedAt: timestamp('last_download_started_at', { withTimezone: true }),
    status: text('status', { enum: FILE_STATUSES }).notNull().default('active'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Set when the sender deletes the share; survives into the tombstone so links can say why they stopped working. */
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    cleanupClaimedAt: timestamp('cleanup_claimed_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('files_status_expires_idx').on(t.status, t.expiresAt),
    check('files_status_check', sql`${t.status} in ('active','expired','revoked','deleting','deleted')`),
    check('files_max_downloads_check', sql`${t.maxDownloads} >= 1`),
    check('files_download_count_check', sql`${t.downloadCount} >= 0 and ${t.downloadCount} <= ${t.maxDownloads}`),
    check('files_active_downloads_check', sql`${t.activeDownloads} >= 0`),
  ],
);

export type FileRow = typeof files.$inferSelect;
export type NewFileRow = typeof files.$inferInsert;
