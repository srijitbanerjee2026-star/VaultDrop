# VaultDrop — Zero-Trust Temporary Digital File Transfer System

VaultDrop is a temporary, privacy-focused file transfer application (similar in concept to Firefox Send / SendSafely). Senders upload sensitive files with configurable expiration times (`10m`, `1h`, `24h`), download limits (`1`, `3`, `10`), and optional password protection, receiving unique sharing links (`/vault/:shareToken`).

This branch (`feat/member1-upload-db`) implements **Member 1's complete backend foundation**: Express + TypeScript setup, Supabase PostgreSQL + Drizzle ORM schema and migrations, local filesystem storage abstraction, Multer multipart upload handling, cryptographic token generation, validation, API documentation, tests, and Member 2 integration interfaces.

---

## Technology Stack

- **Runtime**: Node.js (v20+ / v24 tested)
- **Framework**: Express.js (`4.x`)
- **Language**: TypeScript (`5.7.x`, `strict: true`, `NodeNext`)
- **Database**: Supabase PostgreSQL
- **ORM & Migrations**: Drizzle ORM + Drizzle Kit
- **PostgreSQL Driver**: `postgres` (`postgres-js`)
- **File Uploads**: Multer (streaming to local disk)
- **Validation**: Zod
- **Tokens**: Node.js built-in `crypto.randomBytes`
- **Password Hashing**: `bcrypt` (via shared Member 2 utility in `apps/backend/src/security/password.ts`)
- **Testing**: Vitest + Supertest

---

## Installation (Windows PowerShell)

From the repository root (`VaultDrop/`):

```powershell
npm install
```

Copy the environment template to `.env`:

```powershell
Copy-Item .env.example .env
```

Fill in your Supabase `DATABASE_URL` and secrets in `.env`.

---

## Environment Variables

See `.env.example` (never commit real `.env` files):

| Variable | Description | Example / Default |
|---|---|---|
| `PORT` | Backend HTTP port | `4000` |
| `NODE_ENV` | Runtime environment (`development` / `production`) | `development` |
| `FRONTEND_URL` | Frontend base URL used for CORS and `/vault/:shareToken` share URLs | `http://localhost:5173` |
| `DATABASE_URL` | Supabase PostgreSQL connection string | `postgresql://postgres:your-password@db.your-project-ref.supabase.co:5432/postgres` |
| `STORAGE_PROVIDER` | Active storage provider (`local`, future `supabase` / `s3`) | `local` |
| `UPLOAD_DIR` | Local upload directory path (relative to `apps/backend/` or absolute) | `./uploads` |
| `MAX_FILE_SIZE_BYTES` | Max file size AND max combined upload request size in bytes | `104857600` (100 MB) |
| `MAX_FILES_PER_UPLOAD` | Maximum files accepted in a single multipart request | `10` |
| `JWT_SECRET` | Secret reserved for Member 2 / future signing needs | `replace-with-a-long-random-secret` |

---

## Supabase & Drizzle Setup

1. Create a free project in [Supabase](https://supabase.com/).
2. Open **Project Settings -> Database -> Connection string** and copy the URI (Transaction Pooler port `6543` or Direct Connection port `5432`).
   - `apps/backend/src/db/index.ts` configures `postgres` with `prepare: false` and automatic SSL (`ssl: 'require'`) for Supabase compatibility.
3. Put the connection string into `DATABASE_URL` inside `.env`.
4. Generate or apply Drizzle migrations from `apps/backend/`:

```powershell
# Generate SQL migration files from src/db/schema.ts
npm run db:generate --workspace=apps/backend

# Apply generated migrations to Supabase PostgreSQL
npm run db:migrate --workspace=apps/backend

# Alternative during local prototyping (pushes schema directly)
npm run db:push --workspace=apps/backend
```

---

## Running the Backend (Windows PowerShell)

```powershell
# Development mode with watch reload
npm run dev:backend

# Typecheck & compile TypeScript to apps/backend/dist/
npm run typecheck --workspace=apps/backend
npm run build --workspace=apps/backend

# Production start (after build)
npm run start --workspace=apps/backend
```

---

## Testing

```powershell
# Run all unit and HTTP integration tests (Vitest + Supertest)
npm test --workspace=apps/backend
```

Note: Supertest tests run against a temporary upload directory and an in-memory `FileRepository` mock so they execute safely without live Supabase credentials. Live PostgreSQL persistence tests require a configured `DATABASE_URL`.

---

## API Reference

### 1. Health Check

- **Endpoint**: `GET /api/health`
- **Response (`200 OK`)**:

```json
{
  "status": "ok",
  "service": "vaultdrop-api",
  "timestamp": "2026-12-02T19:00:00.000Z",
  "storageProvider": "local",
  "databaseConfigured": true
}
```

PowerShell test:

```powershell
Invoke-RestMethod -Uri http://localhost:4000/api/health -Method Get
```

### 2. Upload File(s)

- **Endpoint**: `POST /api/upload`
- **Content-Type**: `multipart/form-data`
- **Form Fields**:
  - `file` or `files`: One or multiple files (up to `MAX_FILES_PER_UPLOAD`, default `10`).
  - `expiry` (required): `'10m'` | `'1h'` | `'24h'`
  - `downloadLimit` (required): `1` | `3` | `10`
  - `password` (optional): Passphrase string (`4`–`72` bytes). Empty string or omitted means no password protection.

**Multi-file & Size Policy**:
- Each uploaded file receives its own `shareToken` and individual `/vault/:shareToken` share URL, while files in the same request share an `uploadGroupId`.
- The **100 MB (`104,857,600` bytes)** limit applies **both** per individual file and to the **combined total size** of all files in a single request.

**Success Response (`201 Created`)**:

```json
{
  "success": true,
  "message": "File uploaded successfully",
  "uploadGroupId": "f6a4d0e6-5c61-4d76-a5f8-30a1e8f92e1a",
  "files": [
    {
      "id": "b1925c5d-908f-4484-a92d-689a399817c4",
      "shareToken": "x9K2mP7qR4vW8nZ1bC5dF3hJ6kL0mN2p",
      "shareUrl": "http://localhost:5173/vault/x9K2mP7qR4vW8nZ1bC5dF3hJ6kL0mN2p",
      "originalFileName": "report.pdf",
      "fileSize": 102400,
      "mimeType": "application/pdf",
      "expiresAt": "2026-12-02T20:00:00.000Z",
      "downloadLimit": 3,
      "hasPassword": true,
      "createdAt": "2026-12-02T19:00:00.000Z"
    }
  ],
  "shareToken": "x9K2mP7qR4vW8nZ1bC5dF3hJ6kL0mN2p",
  "shareUrl": "http://localhost:5173/vault/x9K2mP7qR4vW8nZ1bC5dF3hJ6kL0mN2p",
  "expiresAt": "2026-12-02T20:00:00.000Z",
  "maxDownloads": 3,
  "hasPassword": true
}
```

*(Note: Top-level `shareToken`, `shareUrl`, `expiresAt`, `maxDownloads`, and `hasPassword` are included when 1 file is uploaded; for multi-file uploads, iterate over `files`.)*

PowerShell test (`curl.exe`):

```powershell
curl.exe -X POST http://localhost:4000/api/upload `
  -F "file=@.\sample.txt" `
  -F "expiry=1h" `
  -F "downloadLimit=3" `
  -F "password=MySecretPass123"
```

### 3. Share Metadata Lookup (Zero-Trust Integration Interface)

- **Endpoint**: `GET /api/share/:token`
- **Behavior**:
  - Returns `400` if token format is invalid.
  - Returns `404` if share does not exist or `isDeleted = true`.
  - Returns `410` if expired or download limit exhausted (without revealing file metadata).
  - **If password-protected**: Returns `200 OK` with `{ success: true, shareToken, requiresPassword: true, status: "locked", message: "..." }` — **never** reveals filename, file size, MIME type, storage path, or download links before Member 2's password verification.
  - **If unprotected**: Returns `200 OK` with public metadata (`originalFileName`, `fileSize`, `mimeType`, `expiresAt`, `downloadLimit`, `downloadsRemaining`), still omitting `storagePath`, `storedFileName`, and `passwordHash`.

---

## File Storage & Database Schema

- **Local Storage Path**: `apps/backend/uploads/` (gitignored, not served statically).
- **Stored Filenames**: Generated with `crypto.randomUUID()` + validated lowercase extension. User-supplied filenames are sanitized and stored only as `original_file_name` metadata.
- **Database Table (`files`)**:
  - `id` (`uuid`, PK)
  - `upload_group_id` (`uuid`, nullable, indexed)
  - `share_token` (`varchar(128)`, unique, not null)
  - `original_file_name` (`varchar(255)`, not null)
  - `stored_file_name` (`varchar(255)`, unique, not null)
  - `storage_path` (`text`, not null — private)
  - `storage_provider` (`varchar(32)`, default `'local'`)
  - `file_size` (`bigint`, check `> 0 AND <= 104857600`)
  - `mime_type` (`varchar(255)`, not null)
  - `password_hash` (`text`, nullable)
  - `expires_at` (`timestamptz`, not null, indexed)
  - `download_limit` (`integer`, check `> 0`)
  - `downloads_used` (`integer`, default `0`, check `>= 0 AND <= download_limit`)
  - `status` (`varchar(20)`, default `'active'`, check `IN ('active', 'expired', 'deleted')`)
  - `is_deleted` (`boolean`, default `false`)
  - `created_at` (`timestamptz`, default `now()`)
  - `updated_at` (`timestamptz`, default `now()`)

---

## Security Considerations & Current Limitations

- **Zero-Trust Metadata**: Protected files reveal no filename, size, or download URL before password verification.
- **No Static Exposure**: `apps/backend/uploads/` is never mounted with `express.static()`.
- **Orphan Prevention**: Disk files are immediately deleted if validation, hashing, or DB persistence fails (including partial multi-file rollbacks).
- **Current Limitations**:
  - Actual file downloads, atomic `downloads_used` increment, password unlock endpoints, and the `node-cron` cleanup scheduler execution belong to **Member 2** (security helpers already exist in `apps/backend/src/security/`).
  - Files are stored unencrypted on local disk in v1 ("zero-trust" currently applies to link/metadata access control and backend-enforced policies rather than client-side E2EE).
  - No rate limiting is currently applied to `POST /api/upload` or `GET /api/share/:token`.
  - `apps/frontend/src/services/api.ts` currently uses mock mode (`USE_REAL_BACKEND = false`) and targets `/api/files/*` on port `5000`; frontend URL/path alignment is needed when wiring frontend to backend.
