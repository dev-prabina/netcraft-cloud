import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getClientIp, getSession } from '@/lib/auth';
import { encryptSecret, hashPassword } from '@/lib/crypto';
import { generateTotpQrDataUrl, generateTotpSecret, getTotpUri } from '@/lib/totp';
import { recordAudit } from '@/lib/audit';

const patchSchema = z.object({
  action: z.enum([
    'UPDATE_PROFILE',
    'RESET_PASSWORD',
    'FORCE_PASSWORD_CHANGE',
    'SET_STATUS',
    'RESET_2FA',
    'REVOKE_SESSIONS',
  ]),
  username: z.string().min(3).max(40).optional(),
  password: z.string().min(8).max(128).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']).optional(),
  storageQuotaGb: z.number().min(1).max(10000).optional(),
  maxFileSizeMb: z.number().min(1).max(10240).optional(),
  allowedFileTypes: z.string().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { id } = await context.params;
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user || user.role === 'ADMIN') {
    return NextResponse.json({ error: 'User not found' }, { status: 404 });
  }

  const body = await req.json();
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }

  const data = parsed.data;
  const ip = await getClientIp();

  switch (data.action) {
    case 'UPDATE_PROFILE': {
      await prisma.user.update({
        where: { id },
        data: {
          ...(data.username ? { username: data.username } : {}),
          ...(data.storageQuotaGb
            ? { storageQuotaBytes: BigInt(data.storageQuotaGb) * BigInt(1024 * 1024 * 1024) }
            : {}),
          ...(data.maxFileSizeMb
            ? { maxFileSizeBytes: BigInt(data.maxFileSizeMb) * BigInt(1024 * 1024) }
            : {}),
          ...(data.allowedFileTypes ? { allowedFileTypes: data.allowedFileTypes } : {}),
        },
      });
      await recordAudit({
        userId: id,
        actorId: session.id,
        action: 'ADMIN_UPDATE_USER',
        targetType: 'USER',
        targetId: id,
        ipAddress: ip,
      });
      return NextResponse.json({ ok: true });
    }

    case 'RESET_PASSWORD': {
      if (!data.password) {
        return NextResponse.json({ error: 'Password is required' }, { status: 400 });
      }
      const passwordHash = await hashPassword(data.password);
      await prisma.user.update({
        where: { id },
        data: { passwordHash, mustChangePassword: true },
      });
      await recordAudit({
        userId: id,
        actorId: session.id,
        action: 'ADMIN_RESET_PASSWORD',
        targetType: 'USER',
        targetId: id,
        ipAddress: ip,
      });
      return NextResponse.json({ ok: true });
    }

    case 'FORCE_PASSWORD_CHANGE': {
      await prisma.user.update({
        where: { id },
        data: { mustChangePassword: true },
      });
      return NextResponse.json({ ok: true });
    }

    case 'SET_STATUS': {
      if (!data.status) {
        return NextResponse.json({ error: 'Status is required' }, { status: 400 });
      }
      await prisma.user.update({
        where: { id },
        data: { status: data.status },
      });
      if (data.status !== 'ACTIVE') {
        await prisma.session.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await recordAudit({
        userId: id,
        actorId: session.id,
        action: `USER_STATUS_${data.status}`,
        targetType: 'USER',
        targetId: id,
        ipAddress: ip,
      });
      return NextResponse.json({ ok: true });
    }

    case 'RESET_2FA': {
      const secret = generateTotpSecret();
      const uri = getTotpUri(user.username, secret);
      const qrDataUrl = await generateTotpQrDataUrl(uri);
      await prisma.user.update({
        where: { id },
        data: {
          totpSecret: encryptSecret(secret),
          totpEnabled: true,
          totpVerified: false,
          lastTotpToken: null,
        },
      });
      await recordAudit({
        userId: id,
        actorId: session.id,
        action: 'ADMIN_RESET_2FA',
        targetType: 'USER',
        targetId: id,
        ipAddress: ip,
      });
      return NextResponse.json({ ok: true, totp: { secret, uri, qrDataUrl } });
    }

    case 'REVOKE_SESSIONS': {
      await prisma.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await recordAudit({
        userId: id,
        actorId: session.id,
        action: 'ADMIN_REVOKE_SESSIONS',
        targetType: 'USER',
        targetId: id,
        ipAddress: ip,
      });
      return NextResponse.json({ ok: true });
    }
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { id } = await context.params;
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user || user.role === 'ADMIN') {
    return NextResponse.json({ error: 'User not found' }, { status: 404 });
  }

  await prisma.user.delete({ where: { id } });
  await recordAudit({
    actorId: session.id,
    action: 'ADMIN_DELETE_USER',
    targetType: 'USER',
    targetId: id,
    details: { username: user.username },
    ipAddress: await getClientIp(),
  });

  return NextResponse.json({ ok: true });
}
