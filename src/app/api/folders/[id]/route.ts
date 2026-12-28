import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getClientIp, getSession } from '@/lib/auth';
import { getProviderAdapter, type ProviderType } from '@/lib/providers';
import { recordAudit } from '@/lib/audit';
import { getValidGoogleAccessToken } from '@/lib/google-drive-sync';

async function deleteFolderRecursive(userId: string, folderId: string) {
  const [files, subfolders] = await Promise.all([
    prisma.fileItem.findMany({
      where: { userId, folderId },
      include: { storageAccount: true },
    }),
    prisma.folder.findMany({
      where: { userId, parentId: folderId },
      select: { id: true },
    }),
  ]);

  for (const file of files) {
    try {
      const adapter = getProviderAdapter(
        file.storageAccount.provider as ProviderType,
        file.storageAccount.encryptedConfig
      );
      await adapter.deleteFile(file.providerFileId, file.resourceType);
    } catch {
      // Continue cleanup even if remote provider already removed the file
    }
    await prisma.fileItem.delete({ where: { id: file.id } });
  }

  for (const sub of subfolders) {
    await deleteFolderRecursive(userId, sub.id);
  }

  await prisma.folder.delete({ where: { id: folderId } });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await context.params;
  const folder = await prisma.folder.findFirst({
    where: { id, userId: session.id },
    include: { storageAccount: true },
  });
  if (!folder) {
    return NextResponse.json({ error: 'Folder not found' }, { status: 404 });
  }

  if (folder.storageAccount.provider === 'GOOGLE_DRIVE' && folder.providerFolderId) {
    try {
      const accessToken = await getValidGoogleAccessToken(folder.storageAccountId);
      await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folder.providerFolderId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
    } catch {
      // Continue local cleanup even if remote folder was already deleted
    }
  }

  await deleteFolderRecursive(session.id, folder.id);
  await recordAudit({
    userId: session.id,
    actorId: session.id,
    action: 'FOLDER_DELETED_PERMANENTLY',
    targetType: 'FOLDER',
    targetId: id,
    details: { name: folder.name },
    ipAddress: await getClientIp(),
  });

  return NextResponse.json({ ok: true });
}
