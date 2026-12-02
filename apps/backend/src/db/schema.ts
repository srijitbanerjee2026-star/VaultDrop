import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

/**
 * Shared `files` metadata table for VaultDrop.
 *
 * Member 1 writes metadata here on upload.
 * Member 2 reads and updates `downloadsUsed`, `status`, and `isDeleted`
 * during verification, atomic download counting, and scheduled cleanup.
 */
export const files = pgTable(
  'files',
  {
    id: uuid('id').defaultRandom().primaryKey(),

    // Groups multiple files uploaded in the same request while each file keeps its own shareToken
    uploadGroupId: uuid('upload_group_id'),

    // Cryptographically random URL-safe sharing token (unique at DB level)
    shareToken: varchar('share_token', { length: 128 }).notNull().unique(),

    // Sanitized user-facing original filename (never used as a filesystem path)
    originalFileName: varchar('original_file_name', { length: 255 }).notNull(),

    // Server-generated unique filename on disk/object storage
    storedFileName: varchar('stored_file_name', { length: 255 }).notNull().unique(),

    // Private internal storage key/path (never expose to clients)
    storagePath: text('storage_path').notNull(),

    // Enables future migration from 'local' to 'supabase' or 's3'
    storageProvider: varchar('storage_provider', { length: 32 }).notNull().default('local'),

    // File size in bytes (max 100 MB = 104,857,600 bytes)
    fileSize: bigint('file_size', { mode: 'number' }).notNull(),

    mimeType: varchar('mime_type', { length: 255 }).notNull(),

    // Nullable bcrypt password hash (never store or return plaintext)
    passwordHash: text('password_hash'),

    // Expiration timestamp (UTC)
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),

    // Configured max downloads (1, 3, or 10)
    downloadLimit: integer('download_limit').notNull(),

    // Atomically incremented by Member 2 on authorized downloads
    downloadsUsed: integer('downloads_used').notNull().default(0),

    // Lifecycle status aligned with Member 2's cleanup utilities ('active' | 'expired' | 'deleted')
    status: varchar('status', { length: 20 }).notNull().default('active'),

    // Soft-deletion / cleanup completion flag
    isDeleted: boolean('is_deleted').notNull().default(false),

    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_files_expires_at').on(table.expiresAt),
    index('idx_files_active_cleanup').on(table.isDeleted, table.expiresAt),
    index('idx_files_upload_group_id').on(table.uploadGroupId),
    check('chk_files_file_size_positive', sql`${table.fileSize} > 0 AND ${table.fileSize} <= 104857600`),
    check('chk_files_download_limit_positive', sql`${table.downloadLimit} > 0`),
    check(
      'chk_files_downloads_used_bounds',
      sql`${table.downloadsUsed} >= 0 AND ${table.downloadsUsed} <= ${table.downloadLimit}`
    ),
    check('chk_files_status_valid', sql`${table.status} IN ('active', 'expired', 'deleted')`),
  ]
);

export type FileRecord = typeof files.$inferSelect;
export type NewFileRecord = typeof files.$inferInsert;
