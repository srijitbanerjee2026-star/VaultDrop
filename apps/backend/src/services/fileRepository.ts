import { and, eq, gt, lt, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { files, type FileRow, type NewFileRow } from '../db/schema.js';

/** All SQL touching the `files` table lives here. Every mutation that guards a limit is a single conditional UPDATE. */
export class FileRepository {
  constructor(private readonly db: Database) {}

  async insert(values: NewFileRow): Promise<FileRow> {
    const [row] = await this.db.insert(files).values(values).returning();
    return row;
  }

  async findByShareToken(shareToken: string): Promise<FileRow | null> {
    const [row] = await this.db.select().from(files).where(eq(files.shareToken, shareToken)).limit(1);
    return row ?? null;
  }

  async findById(id: string): Promise<FileRow | null> {
    const [row] = await this.db.select().from(files).where(eq(files.id, id)).limit(1);
    return row ?? null;
  }

  /**
   * Atomically claim one download slot. Succeeds only if the share is active, unexpired and under its
   * limit *at the moment of the update*; concurrent callers are serialised by the row lock, so the
   * count can never pass max_downloads. Returns null when no slot was available.
   */
  async reserveDownload(shareToken: string, now: Date): Promise<FileRow | null> {
    const [row] = await this.db
      .update(files)
      .set({
        downloadCount: sql`${files.downloadCount} + 1`,
        activeDownloads: sql`${files.activeDownloads} + 1`,
        lastDownloadStartedAt: now,
      })
      .where(
        and(
          eq(files.shareToken, shareToken),
          eq(files.status, 'active'),
          gt(files.expiresAt, now),
          lt(files.downloadCount, files.maxDownloads),
        ),
      )
      .returning();
    return row ?? null;
  }

  /** Download fully sent: release the in-flight marker, keep the consumed slot. */
  async completeDownload(id: string): Promise<void> {
    await this.db
      .update(files)
      .set({ activeDownloads: sql`greatest(${files.activeDownloads} - 1, 0)` })
      .where(eq(files.id, id));
  }

  /** Download failed or was interrupted: give the slot back. */
  async refundDownload(id: string): Promise<void> {
    await this.db
      .update(files)
      .set({
        activeDownloads: sql`greatest(${files.activeDownloads} - 1, 0)`,
        downloadCount: sql`greatest(${files.downloadCount} - 1, 0)`,
      })
      .where(eq(files.id, id));
  }

  /** Mark an active/expired share as revoked by its owner. Returns false if it was already gone. */
  async revoke(id: string): Promise<boolean> {
    const rows = await this.db
      .update(files)
      .set({ status: 'revoked', revokedAt: new Date() })
      .where(and(eq(files.id, id), sql`${files.status} in ('active','expired')`))
      .returning({ id: files.id });
    return rows.length > 0;
  }

  /** Lazily mark a single share expired (cleanup also does this in bulk). */
  async markExpired(id: string): Promise<void> {
    await this.db.update(files).set({ status: 'expired' }).where(and(eq(files.id, id), eq(files.status, 'active')));
  }
}
