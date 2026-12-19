import crypto from 'crypto';
import { cookies, headers } from 'next/headers';
import { SignJWT, jwtVerify } from 'jose';
import { prisma } from './prisma';
import { hashPassword, hashToken } from './crypto';

const COOKIE_NAME = 'netcraft_session';
const SESSION_DURATION_MS = 1000 * 60 * 60 * 12; // 12 hours

function getJwtSecret(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('SESSION_SECRET must be at least 32 characters');
  }
  return new TextEncoder().encode(secret);
}

// In-memory login rate limiter
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

export function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return { allowed: true };
  }
  if (entry.count >= 10) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  entry.count += 1;
  return { allowed: true };
}

export function resetLoginRateLimit(key: string): void {
  loginAttempts.delete(key);
}

export async function getClientIp(): Promise<string> {
  const h = await headers();
  return h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || '127.0.0.1';
}

export async function ensureBootstrapAdmin(): Promise<void> {
  const adminCount = await prisma.user.count({ where: { role: 'ADMIN' } });
  if (adminCount > 0) return;

  const username = process.env.BOOTSTRAP_ADMIN_USERNAME || 'netcraft';
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || 'netcraft00@@';
  const passwordHash = await hashPassword(password);

  await prisma.user.create({
    data: {
      username,
      passwordHash,
      role: 'ADMIN',
      status: 'ACTIVE',
      mustChangePassword: false,
      totpEnabled: false,
      totpVerified: false,
    },
  });
}

export async function createSession(userId: string, role: string): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
  const h = await headers();
  const ipAddress = h.get('x-forwarded-for')?.split(',')[0]?.trim() || '127.0.0.1';
  const userAgent = h.get('user-agent') || 'Unknown';

  await prisma.session.create({
    data: {
      userId,
      tokenHash,
      role,
      ipAddress,
      userAgent,
      expiresAt,
    },
  });

  const jwt = await new SignJWT({ sub: userId, role, jti: tokenHash })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('12h')
    .sign(getJwtSecret());

  const cookieStore = await cookies();
  cookieStore.set(COOKIE_NAME, jwt, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: expiresAt,
  });

  return jwt;
}

export interface SessionUser {
  id: string;
  username: string;
  role: 'ADMIN' | 'USER';
  mustChangePassword: boolean;
  totpEnabled: boolean;
  totpVerified: boolean;
  storageQuotaBytes: bigint;
  maxFileSizeBytes: bigint;
  allowedFileTypes: string;
  sessionId: string;
}

export async function getSession(): Promise<SessionUser | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(COOKIE_NAME)?.value;
    if (!token) return null;

    const { payload } = await jwtVerify(token, getJwtSecret());
    const jti = payload.jti as string | undefined;
    if (!jti) return null;

    const session = await prisma.session.findUnique({
      where: { tokenHash: jti },
      include: { user: true },
    });

    if (!session || session.revokedAt || session.expiresAt < new Date()) {
      return null;
    }

    const user = session.user;
    if (user.status !== 'ACTIVE') return null;
    if (user.expiresAt && user.expiresAt < new Date()) return null;

    return {
      id: user.id,
      username: user.username,
      role: user.role as 'ADMIN' | 'USER',
      mustChangePassword: user.mustChangePassword,
      totpEnabled: user.totpEnabled,
      totpVerified: user.totpVerified,
      storageQuotaBytes: user.storageQuotaBytes,
      maxFileSizeBytes: user.maxFileSizeBytes,
      allowedFileTypes: user.allowedFileTypes,
      sessionId: session.id,
    };
  } catch {
    return null;
  }
}

export async function destroySession(): Promise<void> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(COOKIE_NAME)?.value;
    if (token) {
      const { payload } = await jwtVerify(token, getJwtSecret());
      if (payload.jti) {
        await prisma.session.updateMany({
          where: { tokenHash: payload.jti as string },
          data: { revokedAt: new Date() },
        });
      }
    }
    cookieStore.delete(COOKIE_NAME);
  } catch {
    const cookieStore = await cookies();
    cookieStore.delete(COOKIE_NAME);
  }
}
