import { defineConfig } from 'drizzle-kit';

// `npm run db:generate` only diffs the schema file; it needs no database connection.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
