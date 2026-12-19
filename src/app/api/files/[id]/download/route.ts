import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getClientIp, getSession } from '@/lib/auth';
import { getProviderAdapter, type ProviderType } from '@/lib/providers';
import { recordAudit } from '@/lib/audit';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  const shareToken = req.nextUrl.searchParams.get('token');
  const { id } = await context.params;

  let file = null;
  if (session) {
    file = await prisma.fileItem.findFirst({
      where: { id, userId: session.id },
      include: { storageAccount: true },
    });
  } else if (shareToken) {
    file = await prisma.fileItem.findFirst({
      where: {
        id,
        shareToken,
        isTrashed: false,
        OR: [{ shareExpiresAt: null }, { shareExpiresAt: { gt: new Date() } }],
      },
      include: { storageAccount: true },
    });
  }

  if (!file) {
    return NextResponse.json({ error: 'File not found or access denied' }, { status: 404 });
  }

  await prisma.fileItem.update({
    where: { id: file.id },
    data: { lastAccessedAt: new Date() },
  });

  if (session) {
    await recordAudit({
      userId: session.id,
      actorId: session.id,
      action: 'FILE_DOWNLOADED',
      targetType: 'FILE',
      targetId: file.id,
      details: { name: file.name },
      ipAddress: await getClientIp(),
    });
  }

  const adapter = getProviderAdapter(
    file.storageAccount.provider as ProviderType,
    file.storageAccount.encryptedConfig
  );

  // If direct URL is supported and requested (e.g., for large Cloudinary downloads)
  if (
    req.nextUrl.searchParams.get('direct') === '1' &&
    adapter.capabilities.supportsDirectUrl &&
    adapter.getDirectDownloadUrl
  ) {
    const directUrl = adapter.getDirectDownloadUrl(file.providerFileId, file.resourceType);
    if (directUrl) {
      return NextResponse.redirect(directUrl);
    }
  }

  const { stream, contentType, contentLength } = await adapter.getDownloadStream(
    file.providerFileId,
    file.resourceType
  );

  const headers = new Headers();
  headers.set('Content-Type', contentType || file.mimeType || 'application/octet-stream');
  headers.set('Content-Disposition', `attachment; filename="${encodeURIComponent(file.name)}"`);
  if (contentLength) {
    headers.set('Content-Length', String(contentLength));
  }

  return new NextResponse(stream as BodyInit, { status: 200, headers });
}
