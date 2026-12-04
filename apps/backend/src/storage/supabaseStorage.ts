import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { LocalStorage, StoragePathError } from './localStorage.js';
import type { FileStorage, StoredEntry, StoredFile } from './types.js';

export interface SupabaseStorageOptions {
  /** Project URL, e.g. https://abcd.supabase.co */
  url: string;
  /** Secret (service role) key. Server-side only: it bypasses Row Level Security. */
  serviceKey: string;
  bucket: string;
  /** Local directory for in-progress uploads (only the `.tmp` subfolder is used). */
  tmpRoot: string;
  /** Per-file limit set on the bucket when VaultDrop creates it. */
  fileSizeLimitBytes: number;
  fetch?: typeof fetch;
}

const LIST_PAGE = 1000;

/**
 * Files in a **private** Supabase Storage bucket, reached only through this server with the secret key.
 * The bucket is never public and no signed URLs are handed out, so every download still passes VaultDrop's
 * expiry, password and download-limit checks. Uploads are received into a local temp directory first
 * (exactly as with LocalStorage) and streamed to Supabase on commit.
 */
export class SupabaseStorage implements FileStorage {
  readonly description: string;
  private readonly tmp: LocalStorage;
  private readonly base: string;
  private readonly fetchFn: typeof fetch;

  constructor(private readonly opts: SupabaseStorageOptions) {
    this.tmp = new LocalStorage(opts.tmpRoot);
    this.base = `${opts.url.replace(/\/+$/, '')}/storage/v1`;
    this.fetchFn = opts.fetch ?? fetch;
    this.description = `Supabase Storage (private bucket "${opts.bucket}")`;
  }

  get tmpDir(): string {
    return this.tmp.tmpDir;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { apikey: this.opts.serviceKey, Authorization: `Bearer ${this.opts.serviceKey}`, ...extra };
  }

  private objectPath(key: string): string {
    if (!LocalStorage.isValidKey(key)) throw new StoragePathError('Invalid storage key');
    return `${encodeURIComponent(this.opts.bucket)}/${key}`;
  }

  /** Create the private bucket if it doesn't exist; refuse to run on a public one. */
  async init(): Promise<void> {
    await this.tmp.init();
    const bucket = encodeURIComponent(this.opts.bucket);
    const res = await this.fetchFn(`${this.base}/bucket/${bucket}`, { headers: this.headers() });
    if (res.ok) {
      const info = (await res.json()) as { public?: boolean };
      if (info.public) {
        throw new Error(`Supabase bucket "${this.opts.bucket}" is public. VaultDrop needs a private bucket; make it private in the Supabase dashboard.`);
      }
      return;
    }
    const body = await res.text();
    if (!isNotFound(res.status, body)) throw new Error(`Supabase Storage: could not read bucket (${res.status}) ${body.slice(0, 200)}`);

    const created = await this.fetchFn(`${this.base}/bucket`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id: this.opts.bucket, name: this.opts.bucket, public: false, file_size_limit: this.opts.fileSizeLimitBytes }),
    });
    if (!created.ok) {
      throw new Error(`Supabase Storage: could not create bucket (${created.status}) ${(await created.text()).slice(0, 200)}`);
    }
    console.log(`[storage] Created private Supabase bucket "${this.opts.bucket}"`);
  }

  newKey(): string {
    return this.tmp.newKey();
  }

  async commit(tmpPath: string, key: string): Promise<void> {
    // Same temp-path check as LocalStorage: only files multer wrote into our temp dir.
    if (path.dirname(path.resolve(tmpPath)) !== this.tmp.tmpDir) throw new StoragePathError('Temp path outside temp dir');
    const st = await fsp.stat(tmpPath);
    const res = await this.fetchFn(`${this.base}/object/${this.objectPath(key)}`, {
      method: 'POST',
      headers: this.headers({
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(st.size),
        'x-upsert': 'false',
        'cache-control': 'no-store',
      }),
      body: Readable.toWeb(fs.createReadStream(tmpPath)) as ReadableStream,
      duplex: 'half',
    } as RequestInit);
    if (!res.ok) {
      throw new Error(`Supabase Storage upload failed (${res.status}) ${(await res.text()).slice(0, 200)}`);
    }
    await this.tmp.removeTmp(tmpPath);
  }

  async openRead(key: string): Promise<StoredFile | null> {
    const res = await this.fetchFn(`${this.base}/object/authenticated/${this.objectPath(key)}`, { headers: this.headers() });
    if (!res.ok || !res.body) {
      const body = await res.text().catch(() => '');
      if (isNotFound(res.status, body)) return null;
      throw new Error(`Supabase Storage download failed (${res.status}) ${body.slice(0, 200)}`);
    }
    const size = Number(res.headers.get('content-length'));
    const stream = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream);
    if (!Number.isFinite(size) || size < 0) {
      stream.destroy();
      throw new Error('Supabase Storage download had no Content-Length');
    }
    return { stream, size };
  }

  async remove(key: string): Promise<boolean> {
    try {
      const res = await this.fetchFn(`${this.base}/object/${encodeURIComponent(this.opts.bucket)}`, {
        method: 'DELETE',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ prefixes: [this.objectPath(key).split('/')[1]] }),
      });
      if (res.ok) return true; // also when nothing matched: already gone counts as success
      const body = await res.text();
      if (isNotFound(res.status, body)) return true;
      console.error(`[storage] Supabase delete failed (${res.status})`);
      return false;
    } catch (err) {
      if (err instanceof StoragePathError) throw err;
      console.error(`[storage] Supabase delete failed (${(err as Error).message})`);
      return false;
    }
  }

  removeTmp(tmpPath: string): Promise<boolean> {
    return this.tmp.removeTmp(tmpPath);
  }

  sweepTmp(maxAgeMs: number, now = Date.now()): Promise<number> {
    return this.tmp.sweepTmp(maxAgeMs, now);
  }

  async listCommitted(): Promise<StoredEntry[]> {
    const out: StoredEntry[] = [];
    for (let offset = 0; ; offset += LIST_PAGE) {
      const res = await this.fetchFn(`${this.base}/object/list/${encodeURIComponent(this.opts.bucket)}`, {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ prefix: '', limit: LIST_PAGE, offset, sortBy: { column: 'name', order: 'asc' } }),
      });
      if (!res.ok) throw new Error(`Supabase Storage list failed (${res.status})`);
      const page = (await res.json()) as { name: string; updated_at?: string; created_at?: string; id?: string | null }[];
      for (const o of page) {
        if (!o.id || !LocalStorage.isValidKey(o.name)) continue; // folders have no id
        const t = Date.parse(o.updated_at ?? o.created_at ?? '');
        if (Number.isFinite(t)) out.push({ key: o.name, mtimeMs: t });
      }
      if (page.length < LIST_PAGE) return out;
    }
  }
}

/** Supabase Storage reports a missing object or bucket as 404, or as 400 with a 404 status code in the body. */
function isNotFound(status: number, body: string): boolean {
  if (status === 404) return true;
  if (status !== 400) return false;
  return /"statusCode"\s*:\s*"?404|not.?found/i.test(body);
}
