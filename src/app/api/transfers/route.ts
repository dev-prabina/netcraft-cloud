import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getClientIp, getSession } from '@/lib/auth';
import { getProviderAdapter, type ProviderType } from '@/lib/providers';
import { recordAudit } from '@/lib/audit';

const transferSchema = z.object({
  fileId: z.string(),
  targetAccountId: z.string(),
});

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const jobs = await prisma.transferJob.findMany({
    where: { userId: session.id },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  return NextResponse.json({
    transfers: jobs.map((j) => ({
      ...j,
      totalBytes: Number(j.totalBytes),
      transferredBytes: Number(j.transferredBytes),
    })),
  });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const parsed = transferSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid transfer request' }, { status: 400 });
  }

  const [sourceFile, targetAccount] = await Promise.all([
    prisma.fileItem.findFirst({
      where: { id: parsed.data.fileId, userId: session.id, isTrashed: false },
      include: { storageAccount: true },
    }),
    prisma.storageAccount.findFirst({
      where: { id: parsed.data.targetAccountId, userId: session.id },
    }),
  ]);

  if (!sourceFile || !targetAccount) {
    return NextResponse.json({ error: 'Source file or target account not found' }, { status: 404 });
  }

  if (sourceFile.storageAccountId === targetAccount.id) {
    return NextResponse.json(
      { error: 'Source and target storage accounts must be different' },
      { status: 400 }
    );
  }

  const job = await prisma.transferJob.create({
    data: {
      userId: session.id,
      sourceAccountId: sourceFile.storageAccountId,
      targetAccountId: targetAccount.id,
      sourceFileId: sourceFile.id,
      fileName: sourceFile.name,
      totalBytes: sourceFile.sizeBytes,
      transferredBytes: BigInt(0),
      status: 'IN_PROGRESS',
    },
  });

  try {
    const sourceAdapter = getProviderAdapter(
      sourceFile.storageAccount.provider as ProviderType,
      sourceFile.storageAccount.encryptedConfig
    );
    const targetAdapter = getProviderAdapter(
      targetAccount.provider as ProviderType,
      targetAccount.encryptedConfig
    );

    const { stream } = await sourceAdapter.getDownloadStream(
      sourceFile.providerFileId,
      sourceFile.resourceType
    );

    // Collect stream into buffer chunks
    const chunks: Uint8Array[] = [];
    const reader = (stream as ReadableStream<Uint8Array>).getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    const buffer = Buffer.concat(chunks);

    const uploadRes = await targetAdapter.uploadFile({
      buffer,
      filename: sourceFile.name,
      mimeType: sourceFile.mimeType,
      folderPath: `netcraft-cloud/users/${session.id}`,
    });

    await prisma.fileItem.create({
      data: {
        userId: session.id,
        storageAccountId: targetAccount.id,
        name: sourceFile.name,
        extension: sourceFile.extension,
        mimeType: sourceFile.mimeType,
        sizeBytes: BigInt(uploadRes.sizeBytes),
        providerFileId: uploadRes.providerFileId,
        resourceType: uploadRes.resourceType,
        secureUrl: uploadRes.secureUrl,
        checksum: uploadRes.checksum || null,
      },
    });

    await prisma.transferJob.update({
      where: { id: job.id },
      data: {
        status: 'COMPLETED',
        transferredBytes: BigInt(uploadRes.sizeBytes),
      },
    });

    await recordAudit({
      userId: session.id,
      actorId: session.id,
      action: 'CROSS_PROVIDER_TRANSFER',
      targetType: 'FILE',
      targetId: sourceFile.id,
      details: {
        fileName: sourceFile.name,
        from: sourceFile.storageAccount.provider,
        to: targetAccount.provider,
      },
      ipAddress: await getClientIp(),
    });

    return NextResponse.json({ ok: true, jobId: job.id });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Transfer failed';
    await prisma.transferJob.update({
      where: { id: job.id },
      data: { status: 'FAILED', errorMessage: message },
    });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
