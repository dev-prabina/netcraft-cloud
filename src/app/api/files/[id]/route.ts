import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getClientIp, getSession } from '@/lib/auth';
import { getProviderAdapter, type ProviderType } from '@/lib/providers';
import { recordAudit } from '@/lib/audit';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await context.params;
  const file = await prisma.fileItem.findFirst({
    where: { id, userId: session.id },
    include: { storageAccount: true },
  });
  if (!file) return NextResponse.json({ error: 'File not found' }, { status: 404 });

  const body = await req.json();
  const ip = await getClientIp();

  if (body.action === 'RENAME' && body.name) {
    const newName = String(body.name).trim();
    const ext = newName.includes('.') ? newName.split('.').pop()?.toLowerCase() || '' : '';
    try {
      const adapter = getProviderAdapter(
        file.storageAccount.provider as ProviderType,
        file.storageAccount.encryptedConfig
      );
      const renamed = await adapter.renameFile(file.providerFileId, newName, file.resourceType);
      await prisma.fileItem.update({
        where: { id },
        data: {
          name: newName,
          extension: ext,
          providerFileId: renamed.providerFileId,
          ...(renamed.secureUrl ? { secureUrl: renamed.secureUrl } : {}),
        },
      });
    } catch {
      // Fallback: update metadata name even if provider rename is restricted
      await prisma.fileItem.update({
        where: { id },
        data: { name: newName, extension: ext },
      });
    }
    return NextResponse.json({ ok: true });
  }

  if (body.action === 'MOVE') {
    await prisma.fileItem.update({
      where: { id },
      data: { folderId: body.folderId ?? null },
    });
    return NextResponse.json({ ok: true });
  }

  if (body.action === 'STAR') {
    await prisma.fileItem.update({
      where: { id },
      data: { isStarred: Boolean(body.isStarred) },
    });
    return NextResponse.json({ ok: true });
  }

  if (body.action === 'TRASH') {
    await prisma.fileItem.update({
      where: { id },
      data: { isTrashed: true, trashedAt: new Date() },
    });
    await recordAudit({
      userId: session.id,
      actorId: session.id,
      action: 'FILE_TRASHED',
      targetType: 'FILE',
      targetId: id,
      details: { name: file.name },
      ipAddress: ip,
    });
    return NextResponse.json({ ok: true });
  }

  if (body.action === 'RESTORE') {
    await prisma.fileItem.update({
      where: { id },
      data: { isTrashed: false, trashedAt: null },
    });
    return NextResponse.json({ ok: true });
  }

  if (body.action === 'CREATE_SHARE') {
    const token = crypto.randomBytes(16).toString('hex');
    const expiresAt = body.hours
      ? new Date(Date.now() + Number(body.hours) * 3600 * 1000)
      : new Date(Date.now() + 7 * 24 * 3600 * 1000);
    await prisma.fileItem.update({
      where: { id },
      data: { shareToken: token, shareExpiresAt: expiresAt },
    });
    return NextResponse.json({ ok: true, shareToken: token, shareExpiresAt: expiresAt });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await context.params;
  const file = await prisma.fileItem.findFirst({
    where: { id, userId: session.id },
    include: { storageAccount: true },
  });
  if (!file) return NextResponse.json({ error: 'File not found' }, { status: 404 });

  try {
    const adapter = getProviderAdapter(
      file.storageAccount.provider as ProviderType,
      file.storageAccount.encryptedConfig
    );
    await adapter.deleteFile(file.providerFileId, file.resourceType);
  } catch (err) {
    console.error('Provider delete error:', err);
  }

  await prisma.fileItem.delete({ where: { id } });
  await recordAudit({
    userId: session.id,
    actorId: session.id,
    action: 'FILE_DELETED_PERMANENTLY',
    targetType: 'FILE',
    targetId: id,
    details: { name: file.name },
    ipAddress: await getClientIp(),
  });

  return NextResponse.json({ ok: true });
}
