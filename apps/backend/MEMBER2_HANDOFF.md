# Member 2 Integration Handoff — VaultDrop Backend

This document reflects the **exact implementation** completed by Member 1 on branch `feat/member1-upload-db`. Nothing here is invented or placeholder—every table, column, route, service, and middleware listed below exists in `apps/backend/`.

---

## 1. Actual Database Schema (`apps/backend/src/db/schema.ts`)

PostgreSQL table name: **`files`** (migration: `apps/backend/drizzle/0000_nervous_arachne.sql`).

| Drizzle Property | SQL Column | PostgreSQL Type | Constraints / Default | Notes for Member 2 |
|---|---|---|---|---|
| `id` | `id` | `uuid` | `PRIMARY KEY DEFAULT gen_random_uuid()` | File UUID |
| `uploadGroupId` | `upload_group_id` | `uuid` | Nullable, indexed (`idx_files_upload_group_id`) | Groups multi-file uploads |
| `shareToken` | `share_token` | `varchar(128)` | `NOT NULL UNIQUE` (`files_share_token_unique`) | Lookup key for `/vault/:shareToken` |
| `originalFileName` | `original_file_name` | `varchar(255)` | `NOT NULL` | Sanitized user-facing filename for `Content-Disposition` |
| `storedFileName` | `stored_file_name` | `varchar(255)` | `NOT NULL UNIQUE` (`files_stored_file_name_unique`) | Server-generated UUID filename |
| `storagePath` | `storage_path` | `text` | `NOT NULL` | Private internal path on local disk; **never expose to clients** |
| `storageProvider` | `storage_provider` | `varchar(32)` | `NOT NULL DEFAULT 'local'` | `'local'` initially (future `'supabase'` / `'s3'`) |
| `fileSize` | `file_size` | `bigint` | `NOT NULL`, `CHECK (> 0 AND <= 104857600)` | Size in bytes |
| `mimeType` | `mime_type` | `varchar(255)` | `NOT NULL` | Content-Type for download streaming |
| `passwordHash` | `password_hash` | `text` | Nullable | `bcrypt` hash (10 rounds) or `null` |
| `expiresAt` | `expires_at` | `timestamptz` | `NOT NULL`, indexed (`idx_files_expires_at`) | UTC expiration timestamp |
| `downloadLimit` | `download_limit` | `integer` | `NOT NULL`, `CHECK (> 0)` | `1`, `3`, or `10` |
| `downloadsUsed` | `downloads_used` | `integer` | `NOT NULL DEFAULT 0`, `CHECK (>= 0 AND <= download_limit)` | Atomically increment on authorized download |
| `status` | `status` | `varchar(20)` | `NOT NULL DEFAULT 'active'`, `CHECK IN ('active','expired','deleted')` | Matches `UpdatableFileRecord['status']` in `cleanup.ts` |
| `isDeleted` | `is_deleted` | `boolean` | `NOT NULL DEFAULT false`, indexed (`idx_files_active_cleanup`) | Set `true` after file deletion |
| `createdAt` | `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Upload timestamp |
| `updatedAt` | `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Update when mutating status/counts |

Type exports in `apps/backend/src/db/schema.ts`:
- `FileRecord` (`typeof files.$inferSelect`)
- `NewFileRecord` (`typeof files.$inferInsert`)

Database client helpers in `apps/backend/src/db/index.ts`:
- `getDb(): AppDatabase` (Drizzle ORM + `postgres` driver with `prepare: false` for Supabase PgBouncer compatibility and automatic SSL for Supabase).
- `checkDatabaseConnection(): Promise<boolean>`
- `closeDbConnection(): Promise<void>`

---

## 2. Actual Backend Folder Structure

```text
apps/backend/
├── drizzle/
│   ├── 0000_nervous_arachne.sql
│   └── meta/
├── scripts/
│   └── drizzle-kit.mjs
├── src/
│   ├── __tests__/
│   │   ├── services.unit.test.ts
│   │   └── upload.api.test.ts
│   ├── config/
│   │   └── env.ts
│   ├── controllers/
│   │   ├── share.controller.ts
│   │   └── upload.controller.ts
│   ├── db/
│   │   ├── index.ts
│   │   └── schema.ts
│   ├── middleware/
│   │   ├── error.middleware.ts
│   │   ├── security.middleware.ts
│   │   └── upload.middleware.ts
│   ├── routes/
│   │   ├── health.routes.ts
│   │   ├── share.routes.ts
│   │   └── upload.routes.ts
│   ├── security/                  # Existing Member 2 modules (preserved untouched)
│   │   ├── __tests__/
│   │   ├── accessControl.ts
│   │   ├── cleanup.ts
│   │   ├── expiry.ts
│   │   ├── password.ts
│   │   └── token.ts
│   ├── services/
│   │   ├── file.repository.ts
│   │   ├── storage.service.ts
│   │   └── upload.service.ts
│   ├── utils/
│   │   ├── errors.ts
│   │   └── generateToken.ts
│   ├── validators/
│   │   └── upload.validator.ts
│   ├── app.ts
│   └── server.ts
├── uploads/
│   └── .gitkeep
├── drizzle.config.ts
├── package.json
└── tsconfig.json
```

---

## 3. Actual Upload Endpoint

- **Method & Path**: `POST /api/upload`
- **Health Check**: `GET /api/health`
- **Share Info (Safe Integration Interface)**: `GET /api/share/:token`

---

## 4. Exact Upload Request Format

- **Headers**: `Content-Type: multipart/form-data`
- **Form Fields**:
  - `file` OR `files`: Binary file upload(s). Max `10` files (`MAX_FILES_PER_UPLOAD`). Each file max `104,857,600` bytes (100 MB), and combined size of all files in one request max `104,857,600` bytes (100 MB). Empty (0-byte) files are rejected (`400`).
  - `expiry`: Required string — `'10m' | '1h' | '24h'`.
  - `downloadLimit`: Required number/string — `1 | 3 | 10`.
  - `password`: Optional string — `4` to `72` UTF-8 bytes (cannot be whitespace-only; `""` or omitted = unprotected).

---

## 5. Exact Upload Response Format

**Success (`201 Created`)**:

```json
{
  "success": true,
  "message": "File uploaded successfully",
  "uploadGroupId": "uuid-v4",
  "files": [
    {
      "id": "uuid-v4",
      "shareToken": "32-char-base64url-token",
      "shareUrl": "http://localhost:5173/vault/32-char-base64url-token",
      "originalFileName": "report.pdf",
      "fileSize": 102400,
      "mimeType": "application/pdf",
      "expiresAt": "2026-12-02T20:00:00.000Z",
      "downloadLimit": 3,
      "hasPassword": true,
      "createdAt": "2026-12-02T19:00:00.000Z"
    }
  ],
  "shareToken": "32-char-base64url-token",
  "shareUrl": "http://localhost:5173/vault/32-char-base64url-token",
  "expiresAt": "2026-12-02T20:00:00.000Z",
  "maxDownloads": 3,
  "hasPassword": true
}
```

- When multiple files are uploaded (`files.length > 1`), `message` is `"N files uploaded successfully"` and the top-level single-file convenience properties (`shareToken`, `shareUrl`, `expiresAt`, `maxDownloads`, `hasPassword`) are omitted; each file in `files[]` has its own `shareToken` and `shareUrl`.

**Error Response (`400` / `413` / `500`)**:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "expiry must be one of: 10m, 1h, or 24h",
    "details": [{ "field": "expiry", "message": "expiry must be one of: 10m, 1h, or 24h" }]
  }
}
```

---

## 6. File Storage Naming Convention

- Implemented in `LocalStorageService.generateStoredFileName(originalFileName)` (`apps/backend/src/services/storage.service.ts`):
  - Format: `<crypto.randomUUID()><safeLowercaseExt>` (e.g., `550e8400-e29b-41d4-a716-446655440000.pdf`).
  - Extension is only kept if it matches `/^\.[a-zA-Z0-9]{1,10}$/`; otherwise no extension is appended.
  - Raw user filenames are NEVER used on disk.

---

## 7. Storage Path Convention

- Files are saved inside `env.UPLOAD_DIR` (defaults to `<repo>/apps/backend/uploads/`).
- `files.storage_path` stores the resolved private path inside `UPLOAD_DIR` (e.g., `C:\...\apps\backend\uploads\<uuid>.pdf`).
- `LocalStorageService` enforces strict containment inside `UPLOAD_DIR` and blocks path traversal (`..`, `/`, `\`, `\0`).
- `apps/backend/uploads/` is NOT exposed via `express.static()`.

---

## 8. Token-Generation Method

- Implemented in `generateShareToken()` (`apps/backend/src/utils/generateToken.ts`):
  - `crypto.randomBytes(24).toString('base64url')` -> 32 URL-safe characters (`[A-Za-z0-9_-]`), 192 bits of entropy.
  - Database uniqueness enforced via `files_share_token_unique`.
  - `UploadService.insertWithTokenRetry()` retries up to `5` times if PostgreSQL returns unique violation `23505`.
  - `buildShareUrl()` constructs `${FRONTEND_URL}/vault/${shareToken}`.

---

## 9. Password-Hash Field and Integration Approach

- `UploadService` imports and calls Member 2's `hashPassword()` from `apps/backend/src/security/password.ts` (`bcrypt`, 10 salt rounds).
- The resulting hash is stored in `files.password_hash` (`null` if no password was provided).
- Member 2 can pass `record.passwordHash` directly to `verifyPassword(providedPassword, record.passwordHash)` or `evaluateDownloadAccess()` in `apps/backend/src/security/accessControl.ts`.
  - **Field mapping note for `evaluateDownloadAccess()`**: Member 2's `FileMetadata` interface uses `filePath`, `downloadCount`, and `maxDownloads`, whereas the Drizzle `FileRecord` uses `storagePath`, `downloadsUsed`, and `downloadLimit`. Map those three properties when calling `evaluateDownloadAccess()`.

---

## 10. Existing Middleware & Services

- **Middleware**:
  - `securityHeadersMiddleware`, `createCorsMiddleware` (`src/middleware/security.middleware.ts`)
  - `createMultipartUploadMiddleware`, `handleMultipartUpload`, `extractUploadedFiles` (`src/middleware/upload.middleware.ts`)
  - `notFoundHandler`, `errorHandler` (`src/middleware/error.middleware.ts`)
- **Services & Repositories**:
  - `LocalStorageService` / `defaultStorageService` (`src/services/storage.service.ts`)
  - `DrizzleFileRepository` / `defaultFileRepository` (`src/services/file.repository.ts`)
  - `UploadService` / `defaultUploadService` (`src/services/upload.service.ts`)

---

## 11. Recommended Integration Points for Member 2

1. **Password Verification & Unlock / Download Endpoints**:
   - Add download/unlock routes in `src/routes/share.routes.ts` (or a new `download.routes.ts` mounted in `src/app.ts` at the `// Member 2 Integration Point` comment).
   - Recommended endpoints:
     - `POST /api/share/:token/verify` (or `/unlock`) — verifies password via `verifyPassword()` / `evaluateDownloadAccess()`, returns protected metadata (`originalFileName`, `fileSize`, `mimeType`, `expiresAt`, `downloadsRemaining`) or streams download.
     - `POST /api/share/:token/download` — verifies access, atomically increments `downloads_used` in PostgreSQL, and streams the file from `record.storagePath` with `Content-Disposition: attachment; filename="..."` (using `record.originalFileName`).
2. **Atomic Download Counting**:
   - Use an atomic SQL `UPDATE` in Drizzle inside `DrizzleFileRepository`:
     ```sql
     UPDATE files
     SET downloads_used = downloads_used + 1, updated_at = NOW()
     WHERE share_token = $1
       AND is_deleted = false
       AND status = 'active'
       AND expires_at > NOW()
       AND downloads_used < download_limit
     RETURNING *;
     ```
   - This prevents concurrent downloads from exceeding `downloadLimit`.
3. **Scheduled Cleanup (`node-cron`)**:
   - Wire `node-cron` in `src/server.ts` (or a `cleanup.scheduler.ts` service started from `server.ts`).
   - Query stale rows where `is_deleted = false AND (expires_at <= NOW() OR downloads_used >= download_limit)`.
   - Call Member 2's `deleteLocalFile(record.storagePath)` (or `defaultStorageService.deleteFile(record.storagePath)`), and mark `isDeleted = true, status = 'deleted'` (or `'expired'`) in PostgreSQL.

---

## 12. Unfinished Functionality (Intentionally Left for Member 2 / Frontend Integration)

- Password unlock & verification endpoint (`POST /api/share/:token/verify` or `/download`).
- Secure streaming file download endpoint.
- Atomic `downloads_used` increment query for concurrency safety.
- `node-cron` scheduled cleanup runner wired to PostgreSQL + `server.ts`.
- Live Supabase DB integration test run (pending user's `DATABASE_URL` credentials).

---

## 13. Known Issues & Integration Notes

- **Frontend API Alignment**: `apps/frontend/src/services/api.ts` currently has `USE_REAL_BACKEND = false`, `API_BASE_URL = 'http://localhost:5000/api'`, calls `/files/upload` and `/files/:token`, and builds share links with `/download/:token` instead of `/vault/:shareToken` on backend port `4000`. Align frontend `api.ts` and routing when integrating.
- **No Rate Limiting**: Add `express-rate-limit` on upload and password-unlock routes before production deployment to prevent upload flooding and brute-force password guessing.
- **Drizzle Workspace Helper**: `apps/backend/scripts/drizzle-kit.mjs` wraps `drizzle-kit` so npm workspace hoisting does not prevent `drizzle-kit` from resolving `apps/backend/node_modules/drizzle-orm`. Always invoke Drizzle commands via `npm run db:generate|db:migrate|db:push|db:studio --workspace=apps/backend`.
