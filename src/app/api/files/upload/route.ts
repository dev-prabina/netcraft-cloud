import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getClientIp, getSession } from '@/lib/auth';
import { getProviderAdapter, type ProviderType } from '@/lib/providers';
import { recordAudit } from '@/lib/audit';
import { assertDatabaseWriteAllowed } from '@/lib/db-guard';

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const dbCheck = await assertDatabaseWriteAllowed(false);
    if (!dbCheck.allowed) {
      return NextResponse.json({ error: dbCheck.reason }, { status: 507 });
    }

    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    const storageAccountId = formData.get('storageAccountId') as string | null;
    const folderId = (formData.get('folderId') as string | null) || null;

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    const opId = `upl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    // Verify folder ownership if folderId is specified
    if (folderId) {
      const ownedFolder = await prisma.folder.findFirst({
        where: { id: folderId, userId: session.id, isTrashed: false },
        select: { id: true },
      });
      if (!ownedFolder) {
        return NextResponse.json(
          { error: 'Target folder not found or access denied' },
          { status: 403 }
        );
      }
    }

    // Enforce max file size (0 = unlimited)
    const maxFileBytes = Number(session.maxFileSizeBytes);
    if (maxFileBytes > 0 && file.size > maxFileBytes) {
      return NextResponse.json(
        {
          error: `File exceeds your maximum allowed file size (${Math.round(
            maxFileBytes / (1024 * 1024)
          )} MB)`,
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
      if (currentUsed + file.size > quotaBytes) {
        return NextResponse.json(
          { error: 'Storage quota exceeded. Free up space or contact administrator.' },
          { status: 413 }
        );
      }
    }

    // Enforce allowed file types
    const ext = file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() || '' : '';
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

    // Resolve target storage account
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
        { error: 'No connected storage account found. Please connect one first.' },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const adapter = getProviderAdapter(account.provider as ProviderType, account.encryptedConfig);
    const folderPath = `netcraft-cloud/users/${session.id}`;
    console.info(
      JSON.stringify({
        opId,
        userId: session.id,
        storageAccountId: account.id,
        provider: account.provider,
        sizeBytes: file.size,
        stage: 'UPLOADING',
      })
    );

    const result = await adapter.uploadFile({
      buffer,
      filename: file.name,
      mimeType: file.type || 'application/octet-stream',
      folderPath,
    });

    if (!result || !result.providerFileId) {
      throw new Error('Storage provider did not return a valid file identifier');
    }

    console.info(
      JSON.stringify({
        opId,
        userId: session.id,
        storageAccountId: account.id,
        provider: account.provider,
        stage: 'SAVING_METADATA',
      })
    );

    const created = await prisma.fileItem.create({
      data: {
        userId: session.id,
        storageAccountId: account.id,
        folderId,
        name: file.name,
        extension: ext,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: BigInt(result.sizeBytes),
        providerFileId: result.providerFileId,
        resourceType: result.resourceType,
        secureUrl: result.secureUrl,
        checksum: result.checksum || null,
      },
      include: {
        storageAccount: { select: { id: true, name: true, provider: true } },
      },
    });

    // Update cached quota in background-safe manner
    adapter
      .getQuota()
      .then((q) =>
        prisma.storageAccount.update({
          where: { id: account.id },
          data: {
            quotaTotalBytes: q.totalBytes !== null ? BigInt(q.totalBytes) : null,
            quotaUsedBytes: q.usedBytes !== null ? BigInt(q.usedBytes) : null,
            quotaAvailableBytes: q.availableBytes !== null ? BigInt(q.availableBytes) : null,
            lastSyncedAt: new Date(),
          },
        })
      )
      .catch(() => {});

    await recordAudit({
      userId: session.id,
      actorId: session.id,
      action: 'FILE_UPLOADED',
      targetType: 'FILE',
      targetId: created.id,
      details: { name: created.name, sizeBytes: result.sizeBytes, provider: account.provider },
      ipAddress: await getClientIp(),
    });

    console.info(
      JSON.stringify({
        opId,
        userId: session.id,
        fileId: created.id,
        stage: 'COMPLETED',
      })
    );

    return NextResponse.json({
      ok: true,
      stage: 'COMPLETED',
      file: {
        ...created,
        sizeBytes: Number(created.sizeBytes),
      },
    });
  } catch (err: unknown) {
    console.error('Upload error:', err);
    const msg =
      err instanceof Error
        ? err.message
        : typeof err === 'object' && err !== null && 'error' in err
          ? String((err as { error?: { message?: string } }).error?.message || 'Upload failed')
          : typeof err === 'object' && err !== null && 'message' in err
            ? String((err as { message?: string }).message)
            : 'Upload failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
