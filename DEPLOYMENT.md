# Deploying VaultDrop

VaultDrop runs as **one Node.js server** that serves the API and the built website. It needs:

| Need | Why | Provided by |
| --- | --- | --- |
| A long-running server (not serverless) | Streams uploads/downloads and runs the cleanup job every 5 minutes | Render / Railway / Fly.io / any VPS |
| Somewhere to keep files | Uploaded files | **Supabase Storage** (private bucket, free tier: 1 GB, 50 MB per file) — or a persistent disk (`STORAGE_DRIVER=local`) |
| PostgreSQL | Share records | **Supabase** (free tier is fine) |
| HTTPS | Protects files and passwords in transit | Automatic on Render/Railway/Fly |

> The **backend** can't run on Vercel or Netlify: serverless functions have no persistent disk, can't run the cleanup job, and cap request bodies at about 4.5 MB. The **website** can go on Vercel, though — see [Option B](#option-b--website-on-vercel-backend-on-render).
>
> **Database:** any PostgreSQL 14+ works (Supabase, Neon, Render Postgres, Railway, your own).
>
> **Files:** with `STORAGE_DRIVER=supabase` they go to a **private** Supabase Storage bucket that only the server can reach (with the secret key), so every download still passes VaultDrop's expiry, password and limit checks. This is what lets the whole stack run on free plans. With `STORAGE_DRIVER=local` they go to `UPLOAD_DIR`, which then must be a persistent disk.

**All-free setup:** Vercel (website) + Render free plan (API) + Supabase free plan (database and files). Limits: the API sleeps after 15 idle minutes (first visit afterwards takes ~30–60 s), files are capped at 50 MB, and file deletion after expiry happens when the API is awake (expired links stop working on time regardless — that's checked on every request).

Run exactly **one instance**: rate-limit counters are kept in memory.

---

## Step 1 — Create the Supabase database

1. Go to https://supabase.com → **New project**. Choose a region near your users and save the database password.
2. Open **Project Settings → Database → Connection string → URI**. Copy the **Transaction pooler** string (port `6543`), for example:
   ```
   postgresql://postgres.abcdefgh:YOUR-PASSWORD@aws-0-ap-south-1.pooler.supabase.com:6543/postgres
   ```
   Replace `[YOUR-PASSWORD]` with the real password. This is your `DATABASE_URL`. **Never commit it.**
3. (Optional) Test it locally before deploying. In `.env` set `DATABASE_URL=...`, then:
   ```powershell
   npm run db:migrate
   ```
   You should see `[migrate] Done.` and a `files` table in Supabase → Table Editor.
   The server also migrates automatically on start (`DB_AUTO_MIGRATE=true` in the Docker image).

## Step 2 — Push the code to GitHub

See [Pushing to GitHub](#pushing-to-github) below. Render deploys from the `main` branch.

## Step 3 — Deploy on Render (free plan)

1. Sign in at https://render.com with GitHub.
2. **New → Blueprint** → select the `VaultDrop` repository. Render reads `render.yaml`: a free web service in Singapore, files in Supabase Storage.
3. Fill in the secrets it asks for:
   - `DATABASE_URL` — the Supabase connection string from Step 1.
   - `SUPABASE_URL` — `https://<project-ref>.supabase.co` (Supabase → Project Settings → API).
   - `SUPABASE_SERVICE_ROLE_KEY` — Supabase → Project Settings → **API Keys** → *Secret keys* (`sb_secret_…`). Server-only; never put it in the website.
   - `CORS_ORIGIN` — leave empty for now; set it to the Vercel URL once the website is deployed (Option B).
   `DOWNLOAD_TICKET_SECRET` is generated automatically. The private bucket `vaultdrop-files` is created on first start.
4. Click **Apply**. The first build takes a few minutes.
5. When it shows **Live**, open `https://<your-service>.onrender.com/api/health` → `{"status":"ok",...}`.

To keep files on a disk instead, set `plan: starter`, add a `disk` mounted at `/data`, and set `STORAGE_DRIVER=local` (disks need a paid instance).

### Alternatives

- **Railway:** New Project → Deploy from GitHub repo (it detects the `Dockerfile`). Add a **Volume** mounted at `/data`. Set the environment variables from the table below.
- **Fly.io:** `fly launch` (uses the Dockerfile), `fly volumes create vaultdrop_data --size 5`, mount it at `/data` in `fly.toml`, and set the secrets with `fly secrets set DATABASE_URL=... DOWNLOAD_TICKET_SECRET=...`.
- **Your own server (VPS):**
  ```bash
  docker build -t vaultdrop .
  docker run -d --name vaultdrop --restart unless-stopped -p 4000:4000 \
    -v vaultdrop-data:/data \
    -e DATABASE_URL='postgresql://...' \
    -e DOWNLOAD_TICKET_SECRET='<48+ random chars>' \
    -e TRUST_PROXY=1 \
    vaultdrop
  ```
  Put Caddy or nginx in front for HTTPS, and raise the proxy's request-body limit above `MAX_FILE_SIZE_BYTES` (nginx: `client_max_body_size 110m;`).

## Option B — website on Vercel, backend on Render

The website is static, so Vercel can host it. The API still runs on Render (Step 3), because it streams large uploads and runs the cleanup job.

1. **Deploy the backend first** (Steps 1–3). Note its URL, e.g. `https://vaultdrop.onrender.com`, and check `https://vaultdrop.onrender.com/api/health`.
2. **Import the repo on Vercel:** https://vercel.com/new → pick `VaultDrop`.
   - **Root Directory:** `apps/frontend` (click *Edit*). Vercel detects Vite; `apps/frontend/vercel.json` sets the build, the page routing and security headers.
   - **Production branch:** `main`.
   - **Environment variable:** `VITE_API_BASE_URL` = your Render URL, no trailing slash (e.g. `https://vaultdrop.onrender.com`).
   - Click **Deploy**. You get a URL like `https://vaultdrop.vercel.app`.
3. **Allow the website to call the API:** in Render → your service → **Environment**, set `CORS_ORIGIN` = your Vercel URL exactly (e.g. `https://vaultdrop.vercel.app`; several can be comma-separated). Save; Render redeploys.
4. Open the Vercel URL and run the checks in Step 4. Share links use the Vercel address; downloads stream straight from Render.

`VITE_API_BASE_URL` is baked in at build time — after changing it, redeploy on Vercel. Preview deployments get their own URLs; add them to `CORS_ORIGIN` if you want them to work against the production API.

## Environment variables (production)

| Variable | Required | Value |
| --- | --- | --- |
| `NODE_ENV` | yes | `production` (set in the image) |
| `DATABASE_URL` | **yes** | Supabase connection string |
| `DOWNLOAD_TICKET_SECRET` | **yes** | 32+ random characters: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `UPLOAD_DIR` | yes | Temp space for uploads in progress (and the files themselves with `STORAGE_DRIVER=local`); `/data/uploads` in the image |
| `STORAGE_DRIVER` | no | `supabase` or `local`; defaults to `supabase` when `SUPABASE_URL` is set |
| `SUPABASE_URL` | with Supabase Storage | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | with Supabase Storage | Secret key (`sb_secret_…`) — server-only |
| `SUPABASE_BUCKET` | no | Default `vaultdrop-files`; created private if missing |
| `DB_AUTO_MIGRATE` | no | `true` applies migrations on start (set in the image) |
| `TRUST_PROXY` | behind a proxy | `1` on Render/Railway/Fly so rate limits see real client IPs |
| `MAX_FILE_SIZE_BYTES` | no | Default 104857600 (100 MB); use 52428800 (50 MB) on Supabase's free plan |
| `MAX_DOWNLOADS_LIMIT` | no | Default 100 |
| `CORS_ORIGIN` | only with Vercel | The website's URL, e.g. `https://vaultdrop.vercel.app` (Option B) |
| `CLEANUP_CRON` | no | Default `*/5 * * * *` |

## Step 4 — Check every feature on the live site

1. Upload a file with a password → you get a link on the "Your link is ready" page.
2. Open the link in a private window → a wrong password is rejected, the right one downloads the file.
3. Upload with **1 download** → download once → reload the link → "No downloads left".
4. Delete a share from **My shares** → the link says "The sender deleted this file".
5. Upload with **10 minutes** → after ~15 minutes the link says "This link has expired", and the service logs show `[cleanup] Run complete`.
6. Toggle light/dark mode in the header.
7. In Supabase → Table Editor → `files`, rows appear with hashed passwords and no plaintext.

## Updating

Push to `main` again. Render rebuilds and redeploys automatically, and new migrations apply on start. Uploaded files survive because they live on the disk.

## Pushing to GitHub

Branches: `backend` (integration work happens here), `frontend`, and `main` (what gets deployed).

```powershell
# 0. Start on the backend branch, get the latest remote state, make sure no secrets are staged
git checkout backend
git fetch origin
git status                      # .env must NOT appear

# 1. Commit in three logical pieces
git add -A apps/backend package.json package-lock.json tsconfig.json .gitignore .env.example
git commit -m "feat(backend): database, uploads, secure downloads, cleanup and tests"

git add -A apps/frontend
git commit -m "feat(frontend): real API integration, redesign, light and dark themes"

git add README.md DEPLOYMENT.md Dockerfile .dockerignore render.yaml
git commit -m "docs: setup and deployment guides, Docker image and Render blueprint"

# 2. Push the backend branch
git push origin backend

# 3. Bring the frontend branch up to date (fast-forward) and push it
git checkout frontend
git pull origin frontend
git merge --ff-only backend
git push origin frontend

# 4. Merge into main: open a pull request backend → main on GitHub and merge it there.
#    Or merge locally:
git checkout main
git pull origin main
git merge --no-ff backend -m "Merge branch 'backend' into main"
git push origin main

# 5. Return to your working branch
git checkout backend
```

If `git merge --ff-only` refuses, the `frontend` branch has commits that `backend` doesn't. Use `git merge backend` instead and resolve any conflicts.
