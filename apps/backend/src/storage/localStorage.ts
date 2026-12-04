import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { FileStorage, StoredEntry, StoredFile } from './types.js';

const STORAGE_KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class StoragePathError extends Error {}

/**
 * Local-filesystem storage. Files are addressed only by server-generated UUID keys; user-supplied
 * names never touch the filesystem, and every resolved path is checked to stay inside the root.
 *
 *   <root>/<uuid>        committed files
 *   <root>/.tmp/<name>   in-progress uploads (never seen by cleanup's DB-driven deletion)
 */
export class LocalStorage implements FileStorage {
  readonly root: string;
  readonly description = 'local disk';
  readonly tmpDir: string;

  constructor(root: string) {
    this.root = path.resolve(root);
    this.tmpDir = path.join(this.root, '.tmp');
  }

  async init(): Promise<void> {
    await fsp.mkdir(this.tmpDir, { recursive: true });
  }

  static isValidKey(key: string): boolean {
    return STORAGE_KEY_RE.test(key);
  }

  newKey(): string {
    return crypto.randomUUID();
  }

  /** Resolve a storage key to an absolute path, refusing anything that is not a plain UUID inside root. */
  pathFor(key: string): string {
    if (!LocalStorage.isValidKey(key)) throw new StoragePathError('Invalid storage key');
    const resolved = path.resolve(this.root, key);
    if (path.dirname(resolved) !== this.root) throw new StoragePathError('Storage path escapes root');
    return resolved;
  }

  /** Move a fully received temp upload into place. The temp file must live in tmpDir. */
  async commit(tmpPath: string, key: string): Promise<void> {
    const resolvedTmp = path.resolve(tmpPath);
    if (path.dirname(resolvedTmp) !== this.tmpDir) throw new StoragePathError('Temp path outside temp dir');
    await fsp.rename(resolvedTmp, this.pathFor(key));
  }

  async stat(key: string): Promise<fs.Stats | null> {
    try {
      return await fsp.stat(this.pathFor(key));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  createReadStream(key: string): fs.ReadStream {
    return fs.createReadStream(this.pathFor(key));
  }

  async openRead(key: string): Promise<StoredFile | null> {
    const st = await this.stat(key);
    return st ? { stream: this.createReadStream(key), size: st.size } : null;
  }

  /** Delete a committed file. Already-missing counts as success. Returns false on any other failure. */
  async remove(key: string): Promise<boolean> {
    return removeQuietly(this.pathFor(key));
  }

  async removeTmp(tmpPath: string): Promise<boolean> {
    const resolved = path.resolve(tmpPath);
    if (path.dirname(resolved) !== this.tmpDir) throw new StoragePathError('Temp path outside temp dir');
    return removeQuietly(resolved);
  }

  /** Committed keys on disk (ignores anything that is not a storage key). */
  async listKeys(): Promise<string[]> {
    const entries = await fsp.readdir(this.root, { withFileTypes: true });
    return entries.filter((e) => e.isFile() && LocalStorage.isValidKey(e.name)).map((e) => e.name);
  }

  /** Remove temp files older than `maxAgeMs` — leftovers from uploads interrupted by a crash. */
  async sweepTmp(maxAgeMs: number, now = Date.now()): Promise<number> {
    let removed = 0;
    for (const name of await fsp.readdir(this.tmpDir)) {
      const p = path.join(this.tmpDir, name);
      try {
        const st = await fsp.stat(p);
        if (st.isFile() && now - st.mtimeMs > maxAgeMs && (await removeQuietly(p))) removed++;
      } catch {
        /* vanished concurrently */
      }
    }
    return removed;
  }

  async listCommitted(): Promise<StoredEntry[]> {
    const out: StoredEntry[] = [];
    for (const key of await this.listKeys()) {
      const mtimeMs = await this.mtimeMs(key);
      if (mtimeMs !== null) out.push({ key, mtimeMs });
    }
    return out;
  }

  async mtimeMs(key: string): Promise<number | null> {
    const st = await this.stat(key);
    return st ? st.mtimeMs : null;
  }
}

async function removeQuietly(p: string): Promise<boolean> {
  try {
    await fsp.unlink(p);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return true;
    console.error(`[storage] Failed to delete file (${code ?? 'unknown error'})`);
    return false;
  }
}
