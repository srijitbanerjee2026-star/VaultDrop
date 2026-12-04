# VaultDrop

Temporary file sharing with links that expire, download limits, optional passwords and automatic deletion.

**Live:** https://vaultdrop-yb9t.onrender.com (free plan: the first visit after 15 idle minutes takes ~30–60 s while the server wakes up)

**Full explanation of the project:** [docs/PROJECT_OVERVIEW.md](docs/PROJECT_OVERVIEW.md) · **Deploying:** [DEPLOYMENT.md](DEPLOYMENT.md)

- **Frontend:** React 18 + Vite + TypeScript + Tailwind (`apps/frontend`)
- **Backend:** Node.js + Express + TypeScript (`apps/backend`)
- **Database:** PostgreSQL (Supabase) via Drizzle ORM; embedded PGlite for local development
- **Storage:** private Supabase Storage bucket (live site) or the local filesystem (`UPLOAD_DIR`, default for development)
- **Hosting:** Render (Docker, free plan) serving both the API and the website
- npm workspaces monorepo

## Quick start (local, no credentials needed)

Requires Node.js ≥ 22.12 (developed on Node 26).

```powershell
npm install
copy .env.example .env
npm run dev              # API on :4000 + UI on http://localhost:3000 (embedded PGlite DB, auto-migrated)
```

Open http://localhost:3000.

Without `DATABASE_URL`, the backend uses an embedded PostgreSQL (PGlite) stored in `./.data/pglite`. It applies migrations automatically. This mode is for development only; production refuses to start without `DATABASE_URL`.

## Using Supabase

1. Create a Supabase project.
2. Go to **Project Settings → Database → Connection string → URI**. Copy the pooler string; transaction mode on port 6543 works.
3. In `.env`, set:
   ```
   DATABASE_URL=postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres
   ```
4. Apply migrations:
   ```powershell
   npm run db:migrate
   ```
   Or set `DB_AUTO_MIGRATE=true` to migrate on server start.

Migrations live in `apps/backend/drizzle/`:
- `0000_init` creates the `files` table.
- `0001_enable_rls` enables row-level security with no policies. Supabase's public REST API therefore cannot read the table; the backend connects as the table owner, so it is unaffected.
- `0002_revoked_at` adds one nullable column.

None of the migrations drop or rewrite data.

After changing `src/db/schema.ts`, run `npm run db:generate` and review the generated SQL before applying it.

## Scripts (repository root)

| Command | What it does |
| --- | --- |
| `npm run dev` | Backend and frontend dev servers together (`dev:backend` / `dev:frontend` run them separately) |
| `npm run build` | Type-checks and builds the frontend (`apps/frontend/dist`) and backend (`apps/backend/dist`) |
| `npm start` | Runs the built backend. It also serves the built frontend from the same origin |
| `npm test` | Backend unit and integration tests (Vitest + Supertest on a real PostgreSQL engine via PGlite) |
| `npm run typecheck` | `tsc` for both workspaces |
| `npm run db:generate` / `npm run db:migrate` | Create a migration from the schema / apply migrations |

## Production deployment

The simplest topology is a single Node process. It serves the API and the built SPA on one origin, so no CORS is needed.

```powershell
npm ci
npm run build
npm run db:migrate
$env:NODE_ENV="production"; npm start
```

Required in production:

- **`DATABASE_URL`**: a Supabase or PostgreSQL connection string.
- **`DOWNLOAD_TICKET_SECRET`**: at least 32 random characters. Generate one with:
  ```powershell
  node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
  ```
- **File storage**: either Supabase Storage (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`; the bucket is created private) or `UPLOAD_DIR` on a persistent volume (`STORAGE_DRIVER=local`).
- **HTTPS**: put a TLS-terminating reverse proxy (Caddy, nginx, a platform load balancer) in front. Set `TRUST_PROXY=1` so rate limits see client IPs, and make the proxy's request-body limit at least `MAX_FILE_SIZE_BYTES`.

To host the frontend separately, build it with `VITE_API_BASE_URL=https://api.example.com` and set `CORS_ORIGIN=https://app.example.com` on the backend.

## How it works

### API

All error responses have the shape `{ "error": { "code", "message" } }`.

| Method & path | Purpose |
| --- | --- |
| `GET /api/health` | Liveness check |
| `GET /api/config` | Public upload limits: max size, expiry presets, blocked extensions |
| `POST /api/files` | Multipart upload: `expiry` (`10m`\|`1h`\|`24h`\|`7d`), `maxDownloads` (1–`MAX_DOWNLOADS_LIMIT`), optional `password`, `fileName`, `file`. Returns `shareToken` and `manageToken` |
| `GET /api/files/:token` | Recipient metadata. Name and size are hidden for password-protected shares |
| `POST /api/files/:token/access` | `{ password? }` → verifies the password and returns a 2-minute signed `downloadUrl` |
| `GET /api/files/:token/download?ticket=…` | Streams the file and consumes one download atomically |
| `GET /api/manage/:id`, `DELETE /api/manage/:id` | Owner view and revoke, with `Authorization: Bearer <manageToken>` |

### Share lifecycle (`files.status`)

| Status | Meaning |
| --- | --- |
| `active` | Downloadable while unexpired and under its limit |
| `expired` | Past `expires_at`; the file is waiting to be deleted |
| `revoked` | The sender deleted the share; the file is waiting to be deleted |
| `deleting` | Claimed by a cleanup run; the physical file is being removed |
| `deleted` | Tombstone kept for 7 days so old links report *why* they stopped working |

Expiry and download limits are independent. Expiry is checked first and always wins, so a share with downloads left still stops working when its time runs out.

### Downloads

1. `POST /access` checks the share state and the bcrypt password, then issues an HMAC-signed ticket bound to that share. The ticket expires after 120 s. The browser can then use a native GET download, and the password never appears in a URL.
2. `GET /download` runs one conditional update:
   ```sql
   UPDATE files SET download_count = download_count + 1, active_downloads = active_downloads + 1
   WHERE share_token = $1 AND status = 'active' AND expires_at > now() AND download_count < max_downloads
   RETURNING *
   ```
   Postgres row locking serialises concurrent requests, so the count can never pass the limit. A `CHECK` constraint backs this up.
3. If the stream fails or the client disconnects before the last byte is handed to the socket, the slot is refunded.

### Cleanup

Cleanup runs every 5 minutes (`CLEANUP_CRON`) and once at startup. See `apps/backend/src/security/cleanup.ts`. It:

1. marks expired shares;
2. claims expired, revoked and exhausted rows with `FOR UPDATE SKIP LOCKED`, skipping any file with a download in progress;
3. deletes the file and then marks the row `deleted`;
4. purges old tombstones;
5. sweeps abandoned temp uploads and unreferenced files older than one hour.

Every step is idempotent, so an interrupted run is completed by the next one. A stale `deleting` claim is re-tried after 10 minutes. A file that is already missing counts as deleted. Runs in one process never overlap. In-progress uploads live in `UPLOAD_DIR/.tmp` and have no database row yet, so cleanup can't delete them.

## Security model

**What VaultDrop does:**

- **Share tokens:** 256-bit random (`crypto.randomBytes`), base64url. The token is the only public identifier.
- **Storage paths:** files are stored under server-generated UUIDs. User file names never reach the filesystem or the bucket, and every resolved path is checked to stay inside `UPLOAD_DIR`. With Supabase Storage the bucket is private, reached only with the server's secret key, and the server refuses to start if it is public; no public or signed file URLs are handed out. Downloads are always `Content-Disposition: attachment` with `application/octet-stream` and `nosniff`.
- **Passwords:** bcrypt with cost 12, verified on the server. Passwords are limited to 72 bytes (bcrypt's maximum) instead of being silently truncated, and are never logged or echoed.
- **Brute force:** 5 wrong passwords per share per IP in 15 minutes, and 25 per share per hour from all IPs, lock further attempts. These limits apply even to the correct password.
- **Other rate limits:** uploads, metadata and downloads are rate-limited per IP.
- **Manage tokens:** stored only as SHA-256 hashes and compared in constant time. The API gives the same 404 for an unknown share and a wrong token, so IDs can't be probed.
- **Upload validation:** server-side size limit (`MAX_FILE_SIZE_BYTES`); executable and script extensions refused (`BLOCKED_EXTENSIONS`); empty files rejected; options validated with zod; partial uploads removed when the request fails or the connection drops.
- **Headers:** nosniff, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and a CSP on the SPA. Internal errors are logged on the server and returned to clients as a generic message.
- **Supabase:** row-level security is enabled on the `files` table, so the anon key can't read it through the REST API.

**What it does not do (stated plainly in the UI as well):**

- **No end-to-end or at-rest encryption.** Files are stored as uploaded. Transport encryption depends on deploying behind HTTPS.
- **Links are bearer credentials.** Anyone with the link (and the password, if set) can download.
- **Rate-limit counters are in memory.** With several backend instances, use a shared store such as Redis.
- **File type checks use the extension.** Content is not scanned for malware.

## Accounts and "My shares"

There are no user accounts. At upload, the browser receives a manage token and stores it in `localStorage`. The **My shares** page uses it to show download counts and expiry, and to delete a share early. Clearing site data loses the ability to manage those shares; the links themselves keep working until they expire.

## Tests

```powershell
npm test
```

There are 86 tests. They run against real PostgreSQL semantics (PGlite in memory, with the real migrations applied) and a real temp upload folder. They cover:

- uploads and their validation;
- token format and uniqueness;
- hiding of internal paths;
- password hashing and verification;
- brute-force lockout and rate limits;
- expiry taking precedence over remaining downloads;
- exact download limits under 12 simultaneous requests;
- refunds on client disconnect mid-stream;
- missing stored files;
- ticket forgery and cross-share reuse;
- revocation;
- every cleanup path: interrupted runs, in-flight downloads, orphans, temp sweeps, tombstones;
- path-traversal rejection;
- the Supabase Storage driver against a mock Supabase server (private bucket, uploads, downloads, refunds, deletion, cleanup) and its configuration.

PGlite runs on a single connection, so the concurrency test checks the logic and the SQL guard but not true parallel contention. For that, the guarantee comes from the conditional `UPDATE` and the `CHECK` constraint on real PostgreSQL.
