import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const [accounts, files] = await Promise.all([
    prisma.storageAccount.findMany({
      where: { userId: session.id },
      orderBy: { isDefault: 'desc' },
    }),
    prisma.fileItem.findMany({
      where: { userId: session.id, isTrashed: false },
      orderBy: { sizeBytes: 'desc' },
      select: {
        id: true,
        name: true,
        extension: true,
        mimeType: true,
        sizeBytes: true,
        storageAccountId: true,
        createdAt: true,
      },
    }),
  ]);

  let totalUsed = 0;
  let totalAvailable = 0;
  let hasAvailable = false;

  const byProvider: Record<string, { used: number; total: number; count: number }> = {};

  for (const acc of accounts) {
    const used = acc.quotaUsedBytes !== null ? Number(acc.quotaUsedBytes) : 0;
    const avail = acc.quotaAvailableBytes !== null ? Number(acc.quotaAvailableBytes) : 0;
    if (acc.quotaUsedBytes !== null) totalUsed += used;
    if (acc.quotaAvailableBytes !== null) {
      totalAvailable += avail;
      hasAvailable = true;
    }

    if (!byProvider[acc.provider]) {
      byProvider[acc.provider] = { used: 0, total: 0, count: 0 };
    }
    byProvider[acc.provider].used += used;
    byProvider[acc.provider].total +=
      acc.quotaTotalBytes !== null ? Number(acc.quotaTotalBytes) : 0;
    byProvider[acc.provider].count += 1;
  }

  // Fallback to tracked file sizes if provider didn't report quota
  const trackedBytes = files.reduce((sum, f) => sum + Number(f.sizeBytes), 0);
  if (totalUsed === 0 && trackedBytes > 0) {
    totalUsed = trackedBytes;
  }

  const byType: Record<string, { count: number; bytes: number }> = {};
  for (const f of files) {
    const category = f.mimeType.startsWith('image/')
      ? 'Images'
      : f.mimeType.startsWith('video/')
        ? 'Videos'
        : f.mimeType.startsWith('audio/')
          ? 'Audio'
          : f.mimeType.includes('pdf') || f.mimeType.includes('document')
            ? 'Documents'
            : ['zip', 'rar', '7z', 'tar', 'gz', 'bin', 'img', 'iso', 'apk'].includes(
                  f.extension.toLowerCase()
                )
              ? 'Binaries & Archives'
              : 'Other';
    if (!byType[category]) byType[category] = { count: 0, bytes: 0 };
    byType[category].count += 1;
    byType[category].bytes += Number(f.sizeBytes);
  }

  return NextResponse.json({
    totalUsedBytes: totalUsed,
    totalAvailableBytes: hasAvailable ? totalAvailable : null,
    totalCapacityBytes: hasAvailable ? totalUsed + totalAvailable : null,
    userQuotaBytes: Number(session.storageQuotaBytes),
    trackedBytes,
    byProvider,
    byType,
    largestFiles: files.slice(0, 8).map((f) => ({
      ...f,
      sizeBytes: Number(f.sizeBytes),
    })),
  });
}
