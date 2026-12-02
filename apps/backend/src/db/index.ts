import { sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import { env } from '../config/env.js';
import * as schema from './schema.js';

export type AppDatabase = PostgresJsDatabase<typeof schema>;

let client: Sql | null = null;
let database: AppDatabase | null = null;

function shouldUseSsl(connectionString: string): boolean {
  if (connectionString.includes('supabase.co') || connectionString.includes('supabase.com')) {
    return true;
  }
  if (connectionString.includes('sslmode=require')) {
    return true;
  }
  return env.NODE_ENV === 'production' && !connectionString.includes('localhost');
}

/**
 * Lazily initializes and returns the Drizzle + postgres-js database instance.
 * Throws a clear configuration error only when a database query is attempted without DATABASE_URL.
 */
export function getDb(): AppDatabase {
  if (database) {
    return database;
  }

  if (!env.DATABASE_URL) {
    throw new Error(
      'DATABASE_URL is not configured. Copy .env.example to .env and set your Supabase PostgreSQL connection string.'
    );
  }

  client = postgres(env.DATABASE_URL, {
    // Required for Supabase Transaction Pooler (PgBouncer on port 6543)
    prepare: false,
    max: 10,
    idle_timeout: 20,
    connect_timeout: 10,
    ssl: shouldUseSsl(env.DATABASE_URL) ? 'require' : undefined,
  });

  database = drizzle(client, { schema });
  return database;
}

/**
 * Verifies live PostgreSQL connectivity (SELECT 1).
 */
export async function checkDatabaseConnection(): Promise<boolean> {
  if (!env.DATABASE_URL) {
    return false;
  }

  try {
    const db = getDb();
    await db.execute(sql`SELECT 1`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Gracefully closes the underlying PostgreSQL connection pool.
 */
export async function closeDbConnection(): Promise<void> {
  if (client) {
    await client.end({ timeout: 5 });
    client = null;
    database = null;
  }
}

export { schema };
