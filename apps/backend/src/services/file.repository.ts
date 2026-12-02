import { eq, inArray } from 'drizzle-orm';
import { getDb, type AppDatabase } from '../db/index.js';
import { files, type FileRecord, type NewFileRecord } from '../db/schema.js';

export interface FileRepository {
  insertFile(record: NewFileRecord): Promise<FileRecord>;
  findByShareToken(shareToken: string): Promise<FileRecord | null>;
  findByUploadGroupId(uploadGroupId: string): Promise<FileRecord[]>;
  deleteByIds(ids: string[]): Promise<void>;
}

/**
 * Checks if a database error is a PostgreSQL unique-constraint violation (code 23505)
 * for `share_token`.
 */
export function isUniqueShareTokenViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: string; constraint_name?: string; cause?: { code?: string; constraint_name?: string } };
  const code = err.code || err.cause?.code;
  const constraint = err.constraint_name || err.cause?.constraint_name || '';

  if (code !== '23505') return false;
  return constraint === '' || constraint.includes('share_token');
}

export class DrizzleFileRepository implements FileRepository {
  private readonly dbOverride?: AppDatabase;

  constructor(dbOverride?: AppDatabase) {
    this.dbOverride = dbOverride;
  }

  private db(): AppDatabase {
    return this.dbOverride ?? getDb();
  }

  public async insertFile(record: NewFileRecord): Promise<FileRecord> {
    const [inserted] = await this.db().insert(files).values(record).returning();
    if (!inserted) {
      throw new Error('Database insert did not return a file record');
    }
    return inserted;
  }

  public async findByShareToken(shareToken: string): Promise<FileRecord | null> {
    const [record] = await this.db()
      .select()
      .from(files)
      .where(eq(files.shareToken, shareToken))
      .limit(1);

    return record ?? null;
  }

  public async findByUploadGroupId(uploadGroupId: string): Promise<FileRecord[]> {
    return this.db()
      .select()
      .from(files)
      .where(eq(files.uploadGroupId, uploadGroupId));
  }

  public async deleteByIds(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db().delete(files).where(inArray(files.id, ids));
  }
}

export const defaultFileRepository = new DrizzleFileRepository();
