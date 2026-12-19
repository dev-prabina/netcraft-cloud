# Deploying NetCraft Cloud on Render

## 1. Prerequisites

- A GitHub repository containing this codebase.
- A Render account connected to your GitHub account.
- For Render PostgreSQL, update `provider = "postgresql"` in `prisma/schema.prisma` before deploying.

## 2. Blueprint Deployment (`render.yaml`)

1. In the Render Dashboard, click **New +** → **Blueprint**.
2. Select your NetCraft Cloud GitHub repository.
3. Render will detect `render.yaml` and provision:
   - Web Service: `netcraft-cloud`
   - PostgreSQL Database: `netcraft-cloud-db`

## 3. Required Environment Variables

Set the following `sync: false` variables in the Render Dashboard:

- `ENCRYPTION_KEY`: 64-character hex string (32 bytes).
- `BOOTSTRAP_ADMIN_USERNAME`: Initial administrator username.
- `BOOTSTRAP_ADMIN_PASSWORD`: Initial administrator password.
- `NEXT_PUBLIC_APP_URL`: Your Render service URL (e.g. `https://netcraft-cloud.onrender.com`).

Optional OAuth variables:
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
- `DROPBOX_CLIENT_ID`, `DROPBOX_CLIENT_SECRET`
- `ONEDRIVE_CLIENT_ID`, `ONEDRIVE_CLIENT_SECRET`

## 4. Database Migrations & Verification

1. After the first deploy, run `npx prisma db push` in the Render Shell (or include it in your build/release command) to sync the PostgreSQL schema.
2. Verify `/api/health` returns `{"status":"ok","database":"connected"}`.
3. Sign in at `/admin/login` using your configured `BOOTSTRAP_ADMIN_USERNAME` and `BOOTSTRAP_ADMIN_PASSWORD`.

## 5. Hosting Notes

- Render's free tier spins down after inactivity and does not provide persistent local container storage; all file metadata lives in PostgreSQL and all binary files live in Cloudinary / connected cloud providers.
