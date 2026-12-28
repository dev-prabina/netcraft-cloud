import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getClientIp, getSession } from '@/lib/auth';
import { getProviderAdapter, type ProviderType } from '@/lib/providers';
import { recordAudit } from '@/lib/audit';
import { syncGoogleDriveAccount } from '@/lib/google-drive-sync';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await context.params;
  const account = await prisma.storageAccount.findFirst({
    where: { id, userId: session.id },
  });
  if (!account) return NextResponse.json({ error: 'Storage account not found' }, { status: 404 });

  const body = await req.json();

  if (body.action === 'DISCONNECT') {
    await prisma.storageAccount.update({
      where: { id },
      data: { status: 'DISCONNECTED', lastError: null },
    });
    await recordAudit({
      userId: session.id,
      actorId: session.id,
      action: 'DRIVE_DISCONNECTED',
      targetType: 'STORAGE_ACCOUNT',
      targetId: id,
      details: { provider: account.provider, name: account.name },
      ipAddress: await getClientIp(),
    });
    return NextResponse.json({ ok: true });
  }

  if (body.action === 'SYNC') {
    try {
      const adapter = getProviderAdapter(account.provider as ProviderType, account.encryptedConfig);
      const test = await adapter.testConnection();
      if (!test.ok) {
        await prisma.storageAccount.update({
          where: { id },
          data: { status: 'ERROR', lastError: test.error || 'Connection failed' },
        });
        return NextResponse.json({ error: test.error || 'Connection failed' }, { status: 400 });
      }
      const quota = await adapter.getQuota();
      if (account.provider === 'GOOGLE_DRIVE') {
        await syncGoogleDriveAccount(account.id, session.id);
      }
      const updated = await prisma.storageAccount.update({
        where: { id },
        data: {
          status: 'CONNECTED',
          lastError: null,
          accountIdentifier: quota.accountIdentifier || account.accountIdentifier,
          quotaTotalBytes: quota.totalBytes !== null ? BigInt(quota.totalBytes) : null,
          quotaUsedBytes: quota.usedBytes !== null ? BigInt(quota.usedBytes) : null,
          quotaAvailableBytes: quota.availableBytes !== null ? BigInt(quota.availableBytes) : null,
          lastSyncedAt: new Date(),
        },
      });
      return NextResponse.json({
        ok: true,
        quotaTotalBytes: updated.quotaTotalBytes !== null ? Number(updated.quotaTotalBytes) : null,
        quotaUsedBytes: updated.quotaUsedBytes !== null ? Number(updated.quotaUsedBytes) : null,
        quotaAvailableBytes:
          updated.quotaAvailableBytes !== null ? Number(updated.quotaAvailableBytes) : null,
        lastSyncedAt: updated.lastSyncedAt,
      });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Sync failed' },
        { status: 500 }
      );
    }
  }

  if (body.isDefault) {
    await prisma.storageAccount.updateMany({
      where: { userId: session.id },
      data: { isDefault: false },
    });
  }

  await prisma.storageAccount.update({
    where: { id },
    data: {
      ...(body.name ? { name: String(body.name).slice(0, 60) } : {}),
      ...(typeof body.isDefault === 'boolean' ? { isDefault: body.isDefault } : {}),
    },
  });

  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await context.params;
  const account = await prisma.storageAccount.findFirst({
    where: { id, userId: session.id },
  });
  if (!account) return NextResponse.json({ error: 'Storage account not found' }, { status: 404 });

  await prisma.storageAccount.delete({ where: { id } });
  await recordAudit({
    userId: session.id,
    actorId: session.id,
    action: 'DRIVE_REMOVED',
    targetType: 'STORAGE_ACCOUNT',
    targetId: id,
    details: { provider: account.provider, name: account.name },
    ipAddress: await getClientIp(),
  });
  return NextResponse.json({ ok: true });
}
