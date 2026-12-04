import { and, eq, inArray, lt, lte, or, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { files } from '../db/schema.js';
import type { LocalStorage } from '../storage/localStorage.js';

export interface CleanupOptions {
  /** A download that started longer ago than this is assumed dead (e.g. process crash) and no longer blocks deletion. */
  staleDownloadMs: number;
  /** A row stuck in 'deleting' longer than this (interrupted cleanup) is claimed again. */
  claimTimeoutMs: number;
  /** How long 'deleted' tombstones are kept so old links still say "expired" instead of "not found". */
  tombstoneRetentionMs: number;
  /** Temp uploads and unreferenced files must be at least this old before they are swept. */
  orphanGraceMs: number;
  batchSize: number;
}

export const DEFAULT_CLEANUP_OPTIONS: CleanupOptions = {
  staleDownloadMs: 60 * 60 * 1000,
  claimTimeoutMs: 10 * 60 * 1000,
  tombstoneRetentionMs: 7 * 24 * 60 * 60 * 1000,
  orphanGraceMs: 60 * 60 * 1000,
  batchSize: 200,
};

export interface CleanupResult {
  markedExpired: number;
  claimed: number;
  deletedFiles: number;
  failedDeletions: number;
  purgedTombstones: number;
  sweptTempFiles: number;
  sweptOrphans: number;
}

/**
 * Cleanup pipeline. Each step is idempotent, so an interrupted run is simply finished by the next one.
 *
 *  1. mark   active shares past expires_at  → 'expired'
 *  2. claim  expired / revoked / exhausted rows with no live download → 'deleting' (SKIP LOCKED, so
 *            several instances never claim the same row; stale claims are re-claimed)
 *  3. delete the physical file (missing = fine), then → 'deleted'. On failure the row stays 'deleting'
 *            and is retried after claimTimeoutMs.
 *  4. purge  old tombstones
 *  5. sweep  temp uploads abandoned by crashes and committed files that no row references
 *
 * In-progress uploads live in the temp directory and have no row yet, so steps 1–3 can never touch them,
 * and step 5 only removes temp files older than orphanGraceMs.
 */
export class CleanupService {
  private running: Promise<CleanupResult> | null = null;
  private readonly opts: CleanupOptions;

  constructor(
    private readonly db: Database,
    private readonly storage: LocalStorage,
    opts: Partial<CleanupOptions> = {},
  ) {
    this.opts = { ...DEFAULT_CLEANUP_OPTIONS, ...opts };
  }

  /** Runs once; if a run is already in progress, returns that run instead of overlapping it. */
  run(now: Date = new Date()): Promise<CleanupResult> {
    if (!this.running) {
      this.running = this.execute(now).finally(() => {
        this.running = null;
      });
    }
    return this.running;
  }

  private async execute(now: Date): Promise<CleanupResult> {
    const o = this.opts;
    const result: CleanupResult = {
      markedExpired: 0,
      claimed: 0,
      deletedFiles: 0,
      failedDeletions: 0,
      purgedTombstones: 0,
      sweptTempFiles: 0,
      sweptOrphans: 0,
    };
    const ago = (ms: number) => new Date(now.getTime() - ms);

    // 1. mark expired
    const expired = await this.db
      .update(files)
      .set({ status: 'expired' })
      .where(and(eq(files.status, 'active'), lte(files.expiresAt, now)))
      .returning({ id: files.id });
    result.markedExpired = expired.length;

    // 2. claim
    const eligible = and(
      or(
        inArray(files.status, ['expired', 'revoked']),
        and(eq(files.status, 'active'), sql`${files.downloadCount} >= ${files.maxDownloads}`),
        and(eq(files.status, 'deleting'), lt(files.cleanupClaimedAt, ago(o.claimTimeoutMs))),
      ),
      or(eq(files.activeDownloads, 0), lt(files.lastDownloadStartedAt, ago(o.staleDownloadMs))),
    );
    const candidates = this.db
      .select({ id: files.id })
      .from(files)
      .where(eligible)
      .limit(o.batchSize)
      .for('update', { skipLocked: true });
    const claimed = await this.db
      .update(files)
      .set({ status: 'deleting', cleanupClaimedAt: now })
      .where(and(inArray(files.id, candidates), eligible))
      .returning({ id: files.id, storageKey: files.storageKey });
    result.claimed = claimed.length;

    // 3. delete
    for (const row of claimed) {
      let ok = false;
      try {
        ok = await this.storage.remove(row.storageKey);
      } catch (err) {
        console.error(`[cleanup] Refusing to delete record ${row.id}:`, (err as Error).message);
      }
      if (ok) {
        await this.db
          .update(files)
          .set({ status: 'deleted', deletedAt: now, activeDownloads: 0 })
          .where(and(eq(files.id, row.id), eq(files.status, 'deleting')));
        result.deletedFiles++;
      } else {
        result.failedDeletions++;
        console.error(`[cleanup] Could not delete file for record ${row.id}; will retry after claim timeout`);
      }
    }

    // 4. purge tombstones
    const purged = await this.db
      .delete(files)
      .where(and(eq(files.status, 'deleted'), lt(files.deletedAt, ago(o.tombstoneRetentionMs))))
      .returning({ id: files.id });
    result.purgedTombstones = purged.length;

    // 5. sweep temp + orphans
    result.sweptTempFiles = await this.storage.sweepTmp(o.orphanGraceMs, now.getTime());
    result.sweptOrphans = await this.sweepOrphans(now);

    return result;
  }

  /** Committed files on disk that no live row references (e.g. crash between file commit and DB insert). */
  private async sweepOrphans(now: Date): Promise<number> {
    const keys = await this.storage.listKeys();
    if (keys.length === 0) return 0;
    const referenced = new Set<string>();
    for (let i = 0; i < keys.length; i += 500) {
      const chunk = keys.slice(i, i + 500);
      const rows = await this.db
        .select({ key: files.storageKey })
        .from(files)
        .where(and(inArray(files.storageKey, chunk), sql`${files.status} <> 'deleted'`));
      rows.forEach((r) => referenced.add(r.key));
    }
    let removed = 0;
    for (const key of keys) {
      if (referenced.has(key)) continue;
      const mtime = await this.storage.mtimeMs(key);
      if (mtime !== null && now.getTime() - mtime > this.opts.orphanGraceMs && (await this.storage.remove(key))) removed++;
    }
    return removed;
  }
}
