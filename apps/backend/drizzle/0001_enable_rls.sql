-- Supabase exposes tables in the public schema through its REST API (PostgREST) to the anon/authenticated roles.
-- VaultDrop only accesses this table from the backend (table owner, which bypasses RLS), so enable RLS
-- with no policies: direct API access is denied. Harmless on plain PostgreSQL.
ALTER TABLE "files" ENABLE ROW LEVEL SECURITY;
