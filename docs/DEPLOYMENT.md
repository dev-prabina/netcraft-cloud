# Deploying NetCraft Cloud on Render with MongoDB Atlas (M0 Free Tier)

## 1. MongoDB Atlas M0 Setup

1. Create a **MongoDB Atlas** account and a dedicated **M0 Free** cluster (`512 MB` storage, `10 GB` rolling 7-day transfer, `500` connections, `100` ops/sec).
2. Create a restricted database user with `readWrite` permissions on the `netcraft_cloud` database.
3. Configure Network Access in Atlas for your Render service's outbound IPs (avoid `0.0.0.0/0` in production unless strictly required).
4. Copy the connection string and append pooling parameters:
   `?retryWrites=true&w=majority&maxPoolSize=5&minPoolSize=0`

## 2. Render Blueprint Deployment (`render.yaml`)

1. In the Render Dashboard, click **New +** → **Blueprint** and select your GitHub repository.
2. Render will provision the `netcraft-cloud` Node.js web service (no PostgreSQL service).
3. Set the following `sync: false` environment variables in Render:
   - `DATABASE_URL`: Your MongoDB Atlas connection string.
   - `ENCRYPTION_KEY`: 64-character hex string (32 bytes).
   - `BOOTSTRAP_ADMIN_USERNAME` & `BOOTSTRAP_ADMIN_PASSWORD`: Initial administrator credentials.
   - `NEXT_PUBLIC_APP_URL`: Your Render service URL.

## 3. Initialize Schema & Verify

1. Run `npx prisma db push` in the Render Shell to create collections and indexes.
2. Verify `/api/health` returns `{"status":"ok","database":"connected","provider":"mongodb"}`.
3. Sign in at `/admin/login` and monitor the **MongoDB M0** tab in the Admin Dashboard (300 MiB warning, 350 MiB high, 375 MiB restricted, 400 MiB growth-protection mode).
