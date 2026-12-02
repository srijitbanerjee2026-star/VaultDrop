import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';
import { defineConfig } from 'drizzle-kit';

for (const envPath of [
  path.resolve(__dirname, '.env'),
  path.resolve(__dirname, '..', '..', '.env'),
]) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  }
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL || 'postgresql://postgres:placeholder@localhost:5432/postgres',
  },
  verbose: true,
  strict: true,
});
