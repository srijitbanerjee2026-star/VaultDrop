import type { Readable } from 'node:stream';

/** A committed file opened for reading. */
export interface StoredFile {
  stream: Readable;
  size: number;
}

/** A committed file seen by the orphan sweep. */
export interface StoredEntry {
  key: string;
  /** Last-modified time in ms since epoch; orphans younger than the grace period are left alone. */
  mtimeMs: number;
}

/**
 * Where uploaded files live. Uploads always arrive in a local temp directory first (multer writes there);
 * `commit` then moves them to permanent storage under a server-generated UUID key. User-supplied names
 * never reach storage.
 */
export interface FileStorage {
  /** Local directory for in-progress uploads. */
  readonly tmpDir: string;
  /** Short label for logs, e.g. "local disk" or "Supabase Storage". */
  readonly description: string;
  init(): Promise<void>;
  newKey(): string;
  /** Move a fully received temp upload into permanent storage. The temp file is gone afterwards. */
  commit(tmpPath: string, key: string): Promise<void>;
  /** Open a committed file, or null if it does not exist. */
  openRead(key: string): Promise<StoredFile | null>;
  /** Delete a committed file. Already-missing counts as success. Returns false on any other failure. */
  remove(key: string): Promise<boolean>;
  removeTmp(tmpPath: string): Promise<boolean>;
  /** Remove temp files older than `maxAgeMs`: leftovers from uploads interrupted by a crash. */
  sweepTmp(maxAgeMs: number, now?: number): Promise<number>;
  /** Every committed file (anything that is not a storage key is ignored). */
  listCommitted(): Promise<StoredEntry[]>;
}
