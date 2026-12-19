# NetCraft Cloud

A unified multi-cloud file management platform.

## Overview

NetCraft Cloud unifies **Cloudinary**, **Google Drive**, **Dropbox**, and **Microsoft OneDrive** behind a secure, Windows-like graphical file explorer. Built for firmware images, archives, media, and everyday files with administrator-controlled user provisioning, 2FAS-compatible TOTP authentication, and AES-256-GCM encrypted credential storage.

## Key Features

- **Administrator-Controlled Accounts:** Fixed administrator identity with full user lifecycle management (create, suspend, reactivate, delete, reset password, reset 2FA, revoke sessions). No public self-signup.
- **2FAS Authenticator TOTP:** Unique per-user TOTP secrets, QR provisioning, and replay protection.
- **Multi-Cloud Provider Adapters:** Cloudinary (`image`, `video`, `raw` binary uploads), Google Drive, Dropbox, and OneDrive.
- **Windows-Like File Explorer:** Nested folders, grid/list views, sorting, unified search, starring, share links, trash/restore, and drag-and-drop uploads.
- **Live Storage Analytics & Cross-Provider Transfers:** Real-time provider-reported quotas, file-type distribution, and cloud-to-cloud file transfers.

## Technology Stack

- **Framework:** Next.js 16 (App Router, TypeScript)
- **Styling:** Tailwind CSS, Lucide Icons
- **Database & ORM:** Prisma ORM (SQLite for local dev, PostgreSQL for production)
- **Authentication & Crypto:** Argon2id (`argon2`), `jose` (HTTP-only JWT sessions), `otplib` + `qrcode`, Node `crypto` (AES-256-GCM)
- **Cloud SDKs:** Official `cloudinary` v2 SDK + official REST APIs for Google Drive, Dropbox, and OneDrive

## Local Development

```bash
npm install
cp .env.example .env
npx prisma db push
npx prisma generate
npm run dev
```

Open `http://localhost:3000`.

## Environment Configuration

See [`.env.example`](.env.example) for all required and optional environment variables. Never commit `.env` or real credentials.

## Deployment on Render

See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for step-by-step Render Blueprint deployment instructions using [`render.yaml`](render.yaml).

## Security

See [`SECURITY.md`](SECURITY.md) for credential encryption, session security, and vulnerability reporting.

## License

MIT License — see [`LICENSE`](LICENSE).
