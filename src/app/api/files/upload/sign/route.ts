import { NextRequest, NextResponse } from 'next/server';
import { v2 as cloudinary } from 'cloudinary';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { decryptSecret } from '@/lib/crypto';
import { assertDatabaseWriteAllowed } from '@/lib/db-guard';

const signSchema = z.object({
  filename: z.string().min(1),
  sizeBytes: z.number().nonnegative(),
  mimeType: z.string().default('application/octet-stream'),
  storageAccountId: z.string().optional(),
  folderId: z.string().nullable().optional(),
});

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const dbCheck = await assertDatabaseWriteAllowed(false);
  if (!dbCheck.allowed) {
    return NextResponse.json({ error: dbCheck.reason }, { status: 507 });
  }

  const body = await req.json();
  const parsed = signSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid upload sign request' }, { status: 400 });
  }

  const { filename, sizeBytes, mimeType, storageAccountId, folderId } = parsed.data;

  // Enforce admin-configured max file size (0 = unlimited)
  const maxFileBytes = Number(session.maxFileSizeBytes);
  if (maxFileBytes > 0 && sizeBytes > maxFileBytes) {
    return NextResponse.json(
      {
        error: `Upload blocked by an administrator-defined limit (${Math.round(
          maxFileBytes / (1024 * 1024)
        )} MB).`,
      },
      { status: 413 }
    );
  }

  // Enforce user storage quota (0 = unlimited)
  const quotaBytes = Number(session.storageQuotaBytes);
  if (quotaBytes > 0) {
    const usedAgg = await prisma.fileItem.aggregate({
      where: { userId: session.id, isTrashed: false },
      _sum: { sizeBytes: true },
    });
    const currentUsed = Number(usedAgg._sum.sizeBytes ?? 0);
    if (currentUsed + sizeBytes > quotaBytes) {
      return NextResponse.json(
        { error: 'Your assigned storage quota does not have sufficient available space.' },
        { status: 413 }
      );
    }
  }

  // Enforce allowed file types
  const ext = filename.includes('.') ? filename.split('.').pop()?.toLowerCase() || '' : '';
  if (session.allowedFileTypes !== '*') {
    const allowed = session.allowedFileTypes
      .split(',')
      .map((s) => s.trim().toLowerCase().replace(/^\./, ''));
    if (!allowed.includes(ext)) {
      return NextResponse.json(
        { error: `File type .${ext} is not permitted by your storage policy.` },
        { status: 403 }
      );
    }
  }

  if (folderId) {
    const ownedFolder = await prisma.folder.findFirst({
      where: { id: folderId, userId: session.id, isTrashed: false },
      select: { id: true },
    });
    if (!ownedFolder) {
      return NextResponse.json({ error: 'Target folder not found or access denied' }, { status: 403 });
    }
  }

  const account = storageAccountId
    ? await prisma.storageAccount.findFirst({
        where: { id: storageAccountId, userId: session.id },
      })
    : await prisma.storageAccount.findFirst({
        where: { userId: session.id },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      });

  if (!account) {
    return NextResponse.json(
      { error: 'No connected storage account found.' },
      { status: 400 }
    );
  }

  if (account.provider === 'GOOGLE_DRIVE') {
    const oauthConfig = JSON.parse(decryptSecret(account.encryptedConfig)) as {
      accessToken: string;
      refreshToken?: string;
      expiresAt?: number;
    };

    let accessToken = oauthConfig.accessToken;
    if (
      oauthConfig.expiresAt &&
      Date.now() > oauthConfig.expiresAt - 60_000 &&
      oauthConfig.refreshToken &&
      process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET
    ) {
      const refreshRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: process.env.GOOGLE_CLIENT_ID,
          client_secret: process.env.GOOGLE_CLIENT_SECRET,
          refresh_token: oauthConfig.refreshToken,
          grant_type: 'refresh_token',
        }),
      });
      if (refreshRes.ok) {
        const refreshed = await refreshRes.json();
        accessToken = refreshed.access_token;
      }
    }

    let parentDriveId: string | undefined;
    if (folderId) {
      const targetFolder = await prisma.folder.findFirst({
        where: { id: folderId, userId: session.id, isTrashed: false },
        select: { providerFolderId: true },
      });
      if (targetFolder?.providerFolderId) {
        parentDriveId = targetFolder.providerFolderId;
      }
    }

    const origin = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin;
    const initRes = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,md5Checksum',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mimeType,
          'X-Upload-Content-Length': String(sizeBytes),
          Origin: origin,
        },
        body: JSON.stringify({
          name: filename,
          mimeType,
          ...(parentDriveId ? { parents: [parentDriveId] } : {}),
        }),
      }
    );

    if (!initRes.ok) {
      let driveErr = `HTTP ${initRes.status}`;
      try {
        const errJson = await initRes.json();
        driveErr = errJson?.error?.message || driveErr;
      } catch {
        // ignore parse error
      }
      return NextResponse.json(
        { error: `Google Drive rejected the upload session (${driveErr}).` },
        { status: 400 }
      );
    }

    const uploadUrl = initRes.headers.get('location');
    if (!uploadUrl) {
      return NextResponse.json(
        { error: 'Google Drive did not return a resumable upload session URL.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      directUpload: true,
      provider: 'GOOGLE_DRIVE',
      storageAccountId: account.id,
      uploadUrl,
    });
  }

  if (account.provider !== 'CLOUDINARY') {
    return NextResponse.json({
      directUpload: false,
      provider: account.provider,
      storageAccountId: account.id,
    });
  }

  const config = JSON.parse(decryptSecret(account.encryptedConfig)) as {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
  };

  const resourceType =
    mimeType.startsWith('image/') && !mimeType.includes('svg')
      ? 'image'
      : mimeType.startsWith('video/') || mimeType.startsWith('audio/')
        ? 'video'
        : 'raw';

  const timestamp = Math.round(Date.now() / 1000);
  const folder = `netcraft-cloud/users/${session.id}`;
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const publicId = `${Date.now()}_${safeName}`;

  const signature = cloudinary.utils.api_sign_request(
    { timestamp, folder, public_id: publicId },
    config.apiSecret.trim()
  );

  return NextResponse.json({
    directUpload: true,
    provider: 'CLOUDINARY',
    storageAccountId: account.id,
    cloudName: config.cloudName.trim(),
    apiKey: config.apiKey.trim(),
    timestamp,
    signature,
    folder,
    publicId,
    resourceType,
  });
}
