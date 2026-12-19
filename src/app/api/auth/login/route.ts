import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { decryptSecret, verifyPassword } from '@/lib/crypto';
import { verifyTotpToken } from '@/lib/totp';
import {
  checkLoginRateLimit,
  createSession,
  ensureBootstrapAdmin,
  getClientIp,
  resetLoginRateLimit,
} from '@/lib/auth';
import { recordAudit } from '@/lib/audit';

const loginSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(256),
  totpCode: z.string().optional(),
  expectedRole: z.enum(['ADMIN', 'USER']).optional(),
});

export async function POST(req: NextRequest) {
  try {
    await ensureBootstrapAdmin();
    const ip = await getClientIp();
    const body = await req.json();
    const parsed = loginSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid request payload' }, { status: 400 });
    }

    const { username, password, totpCode, expectedRole } = parsed.data;
    const rateKey = `${ip}:${username.toLowerCase()}`;
    const rate = checkLoginRateLimit(rateKey);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: `Too many login attempts. Try again in ${rate.retryAfterSec}s.` },
        { status: 429 }
      );
    }

    const user = await prisma.user.findUnique({ where: { username } });
    if (!user) {
      await recordAudit({
        action: 'LOGIN_FAILED',
        details: { username, reason: 'USER_NOT_FOUND' },
        ipAddress: ip,
      });
      return NextResponse.json({ error: 'Invalid username or password' }, { status: 401 });
    }

    if (expectedRole && user.role !== expectedRole) {
      return NextResponse.json(
        {
          error:
            expectedRole === 'ADMIN'
              ? 'This portal is for administrators only.'
              : 'Administrators must sign in through the Admin Portal.',
        },
        { status: 403 }
      );
    }

    if (user.status !== 'ACTIVE') {
      await recordAudit({
        userId: user.id,
        action: 'LOGIN_BLOCKED',
        details: { status: user.status },
        ipAddress: ip,
      });
      return NextResponse.json(
        { error: `Account is ${user.status.toLowerCase()}. Contact administrator.` },
        { status: 403 }
      );
    }

    if (user.expiresAt && user.expiresAt < new Date()) {
      return NextResponse.json({ error: 'Account has expired.' }, { status: 403 });
    }

    const validPassword = await verifyPassword(user.passwordHash, password);
    if (!validPassword) {
      await recordAudit({
        userId: user.id,
        action: 'LOGIN_FAILED',
        details: { reason: 'INVALID_PASSWORD' },
        ipAddress: ip,
      });
      return NextResponse.json({ error: 'Invalid username or password' }, { status: 401 });
    }

    // 2FA check for users with TOTP enabled
    if (user.totpEnabled && user.totpSecret) {
      if (!totpCode) {
        return NextResponse.json({
          requiresTotp: true,
          totpVerified: user.totpVerified,
        });
      }

      const cleanCode = totpCode.replace(/\s+/g, '');
      if (user.lastTotpToken === cleanCode) {
        return NextResponse.json(
          { error: 'This 2FA code was already used. Wait for the next code.' },
          { status: 401 }
        );
      }

      const secret = decryptSecret(user.totpSecret);
      const validTotp = verifyTotpToken(cleanCode, secret);
      if (!validTotp) {
        await recordAudit({
          userId: user.id,
          action: 'LOGIN_FAILED',
          details: { reason: 'INVALID_TOTP' },
          ipAddress: ip,
        });
        return NextResponse.json({ error: 'Invalid 6-digit authentication code' }, { status: 401 });
      }

      await prisma.user.update({
        where: { id: user.id },
        data: {
          lastTotpToken: cleanCode,
          totpVerified: true,
          lastLoginAt: new Date(),
        },
      });
    } else {
      await prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      });
    }

    resetLoginRateLimit(rateKey);
    await createSession(user.id, user.role);
    await recordAudit({
      userId: user.id,
      actorId: user.id,
      action: 'LOGIN_SUCCESS',
      details: { role: user.role },
      ipAddress: ip,
    });

    return NextResponse.json({
      ok: true,
      role: user.role,
      username: user.username,
      mustChangePassword: user.mustChangePassword,
    });
  } catch (err) {
    console.error('Login error:', err);
    return NextResponse.json({ error: 'Authentication service error' }, { status: 500 });
  }
}
