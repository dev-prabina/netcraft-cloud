import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getClientIp, getSession } from '@/lib/auth';
import { getProviderAdapter, type ProviderType } from '@/lib/providers';
import { recordAudit } from '@/lib/audit';
import { getValidGoogleAccessToken } from '@/lib/google-drive-sync';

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

  // Update lastAccessedAt and audit log in background without blocking download start
  prisma.fileItem
    .update({
      where: { id: file.id },
      data: { lastAccessedAt: new Date() },
    })
    .catch(() => {});

  if (session) {
    getClientIp()
      .then((ip) =>
        recordAudit({
          userId: session.id,
          actorId: session.id,
          action: 'FILE_DOWNLOADED',
          targetType: 'FILE',
          targetId: file.id,
          details: { name: file.name },
          ipAddress: ip,
        })
      )
      .catch(() => {});
  }

  if (file.storageAccount.provider === 'GOOGLE_DRIVE') {
    const accessToken = await getValidGoogleAccessToken(file.storageAccountId);
    const driveRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.providerFileId)}?alt=media`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!driveRes.ok || !driveRes.body) {
      return NextResponse.json(
        { error: `Google Drive download failed (${driveRes.status})` },
        { status: driveRes.status || 502 }
      );
    }
    const headers = new Headers();
    headers.set('Content-Type', driveRes.headers.get('content-type') || file.mimeType || 'application/octet-stream');
    headers.set('Content-Disposition', `attachment; filename="${encodeURIComponent(file.name)}"`);
    const len = driveRes.headers.get('content-length');
    if (len) headers.set('Content-Length', len);
    return new NextResponse(driveRes.body, { status: 200, headers });
  }

  const adapter = getProviderAdapter(
    file.storageAccount.provider as ProviderType,
    file.storageAccount.encryptedConfig
  );

  // Redirect directly to Cloudinary CDN when supported to avoid proxying through Render
  if (adapter.capabilities.supportsDirectUrl && adapter.getDirectDownloadUrl) {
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
