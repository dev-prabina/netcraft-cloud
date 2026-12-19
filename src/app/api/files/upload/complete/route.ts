import { NextRequest, NextResponse } from 'next/server';
import { v2 as cloudinary } from 'cloudinary';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getClientIp, getSession } from '@/lib/auth';
import { decryptSecret } from '@/lib/crypto';
import { recordAudit } from '@/lib/audit';
import { assertDatabaseWriteAllowed } from '@/lib/db-guard';

const completeSchema = z.object({
  storageAccountId: z.string(),
  folderId: z.string().nullable().optional(),
  name: z.string().min(1),
  mimeType: z.string().default('application/octet-stream'),
  sizeBytes: z.number().nonnegative(),
  providerFileId: z.string().min(1),
  resourceType: z.string().default('raw'),
  secureUrl: z.string().nullable().optional(),
  checksum: z.string().nullable().optional(),
});

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const dbCheck = await assertDatabaseWriteAllowed(false);
  if (!dbCheck.allowed) {
    return NextResponse.json({ error: dbCheck.reason }, { status: 507 });
  }

  const body = await req.json();
  const parsed = completeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid upload completion payload' }, { status: 400 });
  }

  const data = parsed.data;
  const account = await prisma.storageAccount.findFirst({
    where: { id: data.storageAccountId, userId: session.id },
  });
  if (!account) {
    return NextResponse.json({ error: 'Storage account not found' }, { status: 404 });
  }

  if (data.folderId) {
    const ownedFolder = await prisma.folder.findFirst({
      where: { id: data.folderId, userId: session.id, isTrashed: false },
      select: { id: true },
    });
    if (!ownedFolder) {
      return NextResponse.json({ error: 'Target folder not found' }, { status: 403 });
    }
  }

  const ext = data.name.includes('.') ? data.name.split('.').pop()?.toLowerCase() || '' : '';

  let verifiedPublicId = data.providerFileId;
  let verifiedResourceType = data.resourceType;
  let verifiedSizeBytes = data.sizeBytes;
  let verifiedSecureUrl = data.secureUrl ?? null;
  let verifiedChecksum = data.checksum ?? null;

  if (account.provider === 'CLOUDINARY') {
    const expectedPrefix = `netcraft-cloud/users/${session.id}/`;
    if (!data.providerFileId.startsWith(expectedPrefix)) {
      return NextResponse.json(
        { error: 'Asset public_id does not match authenticated user folder' },
        { status: 403 }
      );
    }

    const config = JSON.parse(decryptSecret(account.encryptedConfig)) as {
      cloudName: string;
      apiKey: string;
      apiSecret: string;
    };

    cloudinary.config({
      cloud_name: config.cloudName.trim(),
      api_key: config.apiKey.trim(),
      api_secret: config.apiSecret.trim(),
      secure: true,
    });

    try {
      const resource = await cloudinary.api.resource(data.providerFileId, {
        resource_type: data.resourceType as 'image' | 'video' | 'raw',
      });
      if (!resource || !resource.public_id) {
        return NextResponse.json(
          { error: 'Cloudinary asset verification failed: asset not found' },
          { status: 400 }
        );
      }
      verifiedPublicId = String(resource.public_id);
      verifiedResourceType = String(resource.resource_type || data.resourceType);
      verifiedSizeBytes = Number(resource.bytes ?? data.sizeBytes);
      verifiedSecureUrl = resource.secure_url ? String(resource.secure_url) : verifiedSecureUrl;
      verifiedChecksum = resource.etag ? String(resource.etag) : verifiedChecksum;
    } catch {
      return NextResponse.json(
        { error: 'Could not verify uploaded asset with Cloudinary Admin API' },
        { status: 400 }
      );
    }
  }

  // Idempotency check: prevent duplicate FileItem records on retry
  const existing = await prisma.fileItem.findFirst({
    where: {
      userId: session.id,
      storageAccountId: account.id,
      providerFileId: verifiedPublicId,
    },
    include: {
      storageAccount: { select: { id: true, name: true, provider: true } },
    },
  });

  if (existing) {
    return NextResponse.json({
      ok: true,
      stage: 'COMPLETED',
      file: {
        ...existing,
        sizeBytes: Number(existing.sizeBytes),
      },
    });
  }

  const created = await prisma.fileItem.create({
    data: {
      userId: session.id,
      storageAccountId: account.id,
      folderId: data.folderId ?? null,
      name: data.name,
      extension: ext,
      mimeType: data.mimeType,
      sizeBytes: BigInt(verifiedSizeBytes),
      providerFileId: verifiedPublicId,
      resourceType: verifiedResourceType,
      secureUrl: verifiedSecureUrl,
      checksum: verifiedChecksum,
    },
    include: {
      storageAccount: { select: { id: true, name: true, provider: true } },
    },
  });

  await recordAudit({
    userId: session.id,
    actorId: session.id,
    action: 'FILE_UPLOADED_DIRECT',
    targetType: 'FILE',
    targetId: created.id,
    details: { name: created.name, sizeBytes: data.sizeBytes, provider: account.provider },
    ipAddress: await getClientIp(),
  });

  return NextResponse.json({
    ok: true,
    stage: 'COMPLETED',
    file: {
      ...created,
      sizeBytes: Number(created.sizeBytes),
    },
  });
}
