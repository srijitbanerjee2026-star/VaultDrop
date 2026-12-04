# VaultDrop — Project Overview

**Live site:** https://vaultdrop-yb9t.onrender.com
**Repository:** https://github.com/srijitbanerjee2026-star/VaultDrop

VaultDrop is a temporary file-sharing website. You upload a file, choose how long the link lives and how many times it can be downloaded, optionally add a password, and get a link to send. When the time runs out or the downloads are used up, the link stops working and the file is deleted automatically. No account is needed.

---

## 1. What a user can do

| Feature | Details |
| --- | --- |
| Upload a file | Drag-and-drop or file picker; live progress bar with percentage, bytes sent, time left, and a Cancel button. Max 50 MB on the live site. |
| Link lifetime | 10 minutes, 1 hour, 24 hours or 7 days. |
| Download limit | 1, 3, 10 or 25 downloads. |
| Password (optional) | 4–72 characters. The recipient must enter it; the file name stays hidden until they do. |
| Share page | "Your link is ready": copy button, preview-as-recipient link, expiry time, downloads allowed, password status. |
| Download page | Shows file name, size, time left and downloads left; password box if needed; one-click download. |
| My shares | Lists files sent from this browser with live download counts and expiry; **Delete now** removes a share immediately. |
| Clear error states | Link not found, expired, download limit reached, deleted by sender, too many wrong passwords, server waking up. |
| Light / dark / system theme | Toggle in the header; dark ("Obsidian") is the default. |
| Works on phones | Responsive layout down to 375 px wide. |

**Blocked file types:** executables and scripts (`exe, msi, bat, cmd, com, scr, ps1, vbs, js, jar, lnk, dll, sh`). Empty files are rejected.

---

## 2. Technology used

### Frontend (`apps/frontend`)
| Tech | Used for |
| --- | --- |
| **React 18** + **TypeScript** | The user interface |
| **Vite 5** | Dev server and production build; proxies `/api` to the backend during development |
| **Tailwind CSS 3** | Styling, through a custom design-token system (CSS variables) |
| **lucide-react** | Icons |
| Custom History-API router | Page routing (`/`, `/s/:id`, `/d/:token`, `/files`) without a router library |
| `XMLHttpRequest` | Upload with real progress events (fetch can't report upload progress) |
| `localStorage` | Theme choice and the "My shares" list (with each share's private manage token) |

### Backend (`apps/backend`)
| Tech | Used for |
| --- | --- |
| **Node.js 22** + **Express 4** + **TypeScript** (ESM) | HTTP API and serving the built website |
| **multer** | Receiving multipart uploads into a temp folder, with size/field limits |
| **zod** | Validating every request and the environment configuration |
| **bcrypt** (cost 12) | Hashing share passwords |
| **Drizzle ORM** + **postgres.js** | Database access and migrations |
| **PGlite** | Embedded PostgreSQL for local development and tests (no install needed) |
| **node-cron** | Running the cleanup job every 5 minutes |
| Node `crypto` | Random tokens, HMAC download tickets, SHA-256 manage-token hashes |

### Data and hosting
| Service | Role | Plan |
| --- | --- | --- |
| **Supabase PostgreSQL** | Share records (`files` table) | Free |
| **Supabase Storage** | The uploaded files, in a **private** bucket `vaultdrop-files` | Free (1 GB total, 50 MB per file) |
| **Render** | Runs the Docker container (API + website), Singapore region | Free (sleeps after 15 idle minutes) |
| **GitHub** | Source code; Render redeploys automatically on every push to `main` | — |

### Tooling
npm workspaces monorepo · Vitest + Supertest (86 tests) · Docker (`node:22-bookworm-slim`) · `render.yaml` Blueprint · optional `vercel.json` if the website is ever hosted separately on Vercel.

---

## 3. How it works

```
Browser ──HTTPS──▶ Render (Express)
                     ├─ serves the React website
                     ├─ /api/* ──▶ Supabase Postgres (share records)
                     └─ files  ──▶ Supabase Storage (private bucket, secret key only)
```

### Upload
1. The browser sends the file plus options (`expiry`, `maxDownloads`, `password?`) to `POST /api/files`.
2. multer writes it to a temp folder. The server re-checks size, file type, options and password rules — the browser's checks are only for convenience.
3. The file is streamed to Supabase Storage under a random **UUID** name (the real file name is only stored in the database, never used as a path).
4. A database row is created with: a 256-bit random **share token** (the link), a **manage token** (stored only as a SHA-256 hash), the bcrypt password hash, limits and expiry time.
5. The browser receives the link and the manage token, saves them in "My shares", and shows the share page.

### Download
1. The recipient opens `/d/<token>`; the page asks `GET /api/files/:token` for the status (name hidden if password-protected).
2. Clicking **Download** sends `POST /api/files/:token/access` with the password (in the request body, never the URL). The server checks it with bcrypt and returns a **download ticket**: an HMAC-signed URL valid for 2 minutes and only for that share.
3. `GET /api/files/:token/download?ticket=…` claims one download in a **single atomic database update** — it only succeeds if the share is active, unexpired and under its limit, so 10 people clicking at once can never exceed a limit of 3. A database `CHECK` constraint backs this up.
4. The file streams from Supabase Storage through the server to the browser as an attachment. If the transfer breaks before the last byte, the download is **refunded** (not counted).

### Expiry and limits
Expiry and download limit are independent; **expiry always wins** — a link with downloads left still stops at its expiry time. Both are checked on every request, so links stop on time even if the server was asleep.

### Automatic cleanup (every 5 minutes, and at startup)
1. Mark expired shares.
2. Claim expired, revoked and used-up shares (`FOR UPDATE SKIP LOCKED`, skipping any download still in progress).
3. Delete the file from storage, then mark the row `deleted`.
4. Keep a small "tombstone" record for 7 days so old links can say *why* they stopped working, then purge it.
5. Remove leftover temp uploads and stored files that no record points to (after a 1-hour grace period).

Every step can safely be repeated, so an interrupted run is finished by the next one.

### Share states
`active` → `expired` / `revoked` → `deleting` → `deleted` (tombstone for 7 days).

---

## 4. Security — what it does and doesn't do

**Does:**
- Unguessable links: 256-bit random tokens.
- Passwords stored only as **bcrypt** hashes (cost 12), checked on the server, never logged or put in URLs.
- **Brute-force lockout:** 5 wrong passwords per share per IP in 15 min, 25 per share per hour overall.
- **Rate limits** per IP: 30 uploads/hour, 60 page/access requests and 60 downloads per 15 min.
- Files kept in a **private** bucket reachable only with the server's secret key; the server refuses to start if the bucket is public. No public or signed file URLs are ever handed out.
- Stored under random names; real names never touch storage paths; downloads are always forced as attachments (`nosniff`, `octet-stream`).
- Manage tokens stored as SHA-256 hashes, compared in constant time; same "not found" for wrong token and unknown share.
- Security headers: Content-Security-Policy, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `nosniff`.
- Row Level Security enabled on the database table, and Supabase's public Data API turned off.
- HTTPS on the live site (Render).
- Secrets live only in `.env` (git-ignored) and Render's environment settings.

**Doesn't (stated honestly in the app's FAQ too):**
- **No end-to-end encryption.** Files are encrypted in transit (HTTPS) but stored as uploaded.
- Anyone with the link (and password, if set) can download until it expires.
- File types are checked by extension; content isn't scanned for malware.
- Rate-limit counters live in memory (fine for the single instance that runs).

---

## 5. Design

"Obsidian + Acid Lime" identity:
- Dark default: background `#10120F`, surfaces `#1B1F19` / `#292F25`, text `#F2F1E9` / `#9A9D91`, borders `#343B2C`.
- **Lime `#C4F36B`** only for primary buttons, selected options, progress and active states; olive text replaces lime on light backgrounds for contrast.
- Warm "bone" light theme with the same structure.
- Inter for text, JetBrains Mono for technical labels and the spec table.
- No gradients, glows or glassmorphism; theme applied before first paint (no flash).

---

## 6. Project structure

```
apps/
  backend/
    src/
      config.ts            environment validation (zod)
      app.ts, server.ts    Express app + startup (DB, storage, cleanup cron)
      routes/files.ts      all /api endpoints
      db/                  Drizzle schema, client, migrate script
      storage/             local-disk and Supabase Storage drivers
      security/            tokens, tickets, passwords, access rules, cleanup, cron
      middleware/          rate limiter, security headers, CORS, errors
      __tests__/           86 Vitest tests
    drizzle/               SQL migrations (0000 init, 0001 RLS, 0002 revoked_at)
  frontend/
    src/pages/             HomePage, SharePage, DownloadPage, FilesPage
    src/components/        Uploader, dropzone, layout, theme toggle, status panel, ui/*
    src/lib/               API client, router, retry hook, theme, formatting
scripts/dev.mjs            starts backend + frontend together
Dockerfile, render.yaml    production build and Render Blueprint
DEPLOYMENT.md              step-by-step deployment guide
```

---

## 7. Running it locally

```powershell
npm install
copy .env.example .env
npm run dev          # backend on :4000, website on http://localhost:3000
npm test             # 86 tests
```
With an empty `.env` it uses an embedded database and the local disk — no accounts needed. Fill in `DATABASE_URL`, `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to use Supabase instead.

---

## 8. Known limits of the free setup
- The server sleeps after 15 idle minutes; the first visit afterwards takes ~30–60 s (the page shows "waiting for the server" and retries automatically).
- 50 MB per file, 1 GB total storage.
- File deletion after expiry happens when the server is awake (expired links stop working on time regardless).
