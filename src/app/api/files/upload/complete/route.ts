import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getClientIp, getSession } from '@/lib/auth';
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

  const created = await prisma.fileItem.create({
    data: {
      userId: session.id,
      storageAccountId: account.id,
      folderId: data.folderId ?? null,
      name: data.name,
      extension: ext,
      mimeType: data.mimeType,
      sizeBytes: BigInt(data.sizeBytes),
      providerFileId: data.providerFileId,
      resourceType: data.resourceType,
      secureUrl: data.secureUrl ?? null,
      checksum: data.checksum ?? null,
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
