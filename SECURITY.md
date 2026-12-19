# Security Policy

## Architecture & Controls

- **Password Hashing:** Argon2id (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 4`).
- **Credential Encryption:** Cloudinary API secrets, OAuth tokens, and TOTP secrets are encrypted at rest using AES-256-GCM with an external `ENCRYPTION_KEY`.
- **Sessions:** HTTP-only, `SameSite=Lax`, signed JWTs (`jose`) backed by database session revocation.
- **RBAC:** Strict server-side role checks (`ADMIN` vs `USER`) and per-user ownership verification on every file, folder, and storage account operation.
- **Rate Limiting:** Sliding-window rate limiting on authentication endpoints.

## Reporting a Vulnerability

Please report security issues privately to the repository maintainer rather than opening a public issue.
