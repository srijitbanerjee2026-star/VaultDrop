# Deploying VaultDrop

VaultDrop runs as **one Node.js server** that serves the API and the built website. It needs:

| Need | Why | Provided by |
| --- | --- | --- |
| A long-running server (not serverless) | Streams uploads/downloads and runs the cleanup job every 5 minutes | Render / Railway / Fly.io / any VPS |
| A **persistent disk** | Uploaded files live in `UPLOAD_DIR` | The host's disk/volume feature |
| PostgreSQL | Share records | **Supabase** (free tier is fine) |
| HTTPS | Protects files and passwords in transit | Automatic on Render/Railway/Fly |

> Vercel and Netlify are **not** suitable: serverless functions have no persistent disk and can't run the cleanup job.

Run exactly **one instance**: files are on that instance's disk and rate-limit counters are in its memory.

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

## Step 3 — Deploy on Render (recommended)

1. Sign in at https://render.com with GitHub.
2. **New → Blueprint** → select the `VaultDrop` repository. Render reads `render.yaml` and proposes a web service with a 5 GB disk mounted at `/data`.
3. When asked for `DATABASE_URL`, paste the Supabase string from Step 1. `DOWNLOAD_TICKET_SECRET` is generated automatically.
4. Click **Apply**. The first build takes a few minutes.
5. When it shows **Live**, open `https://<your-service>.onrender.com/api/health` → `{"status":"ok",...}`, then open the site.

Persistent disks need a paid instance (Render "Starter"). On the free plan the disk is wiped on every deploy and restart, so uploaded files would be lost.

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

## Environment variables (production)

| Variable | Required | Value |
| --- | --- | --- |
| `NODE_ENV` | yes | `production` (set in the image) |
| `DATABASE_URL` | **yes** | Supabase connection string |
| `DOWNLOAD_TICKET_SECRET` | **yes** | 32+ random characters: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `UPLOAD_DIR` | yes | A path on the persistent disk, e.g. `/data/uploads` (set in the image) |
| `DB_AUTO_MIGRATE` | no | `true` applies migrations on start (set in the image) |
| `TRUST_PROXY` | behind a proxy | `1` on Render/Railway/Fly so rate limits see real client IPs |
| `MAX_FILE_SIZE_BYTES` | no | Default 104857600 (100 MB) |
| `MAX_DOWNLOADS_LIMIT` | no | Default 100 |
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
