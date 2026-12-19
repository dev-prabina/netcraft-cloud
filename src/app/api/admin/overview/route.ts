import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const [
    totalUsers,
    activeUsers,
    suspendedUsers,
    totalFiles,
    totalFolders,
    fileSum,
    accounts,
    recentLogs,
  ] = await Promise.all([
    prisma.user.count({ where: { role: 'USER' } }),
    prisma.user.count({ where: { role: 'USER', status: 'ACTIVE' } }),
    prisma.user.count({ where: { role: 'USER', status: 'SUSPENDED' } }),
    prisma.fileItem.count({ where: { isTrashed: false } }),
    prisma.folder.count({ where: { isTrashed: false } }),
    prisma.fileItem.aggregate({ _sum: { sizeBytes: true } }),
    prisma.storageAccount.findMany({
      select: { provider: true, status: true, quotaUsedBytes: true },
    }),
    prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 15,
      include: { user: { select: { username: true } } },
    }),
  ]);

  const providerStats: Record<string, { count: number; connected: number; errors: number }> = {};
  for (const acc of accounts) {
    if (!providerStats[acc.provider]) {
      providerStats[acc.provider] = { count: 0, connected: 0, errors: 0 };
    }
    providerStats[acc.provider].count += 1;
    if (acc.status === 'CONNECTED') providerStats[acc.provider].connected += 1;
    if (acc.status === 'ERROR' || acc.status === 'EXPIRED') providerStats[acc.provider].errors += 1;
  }

  return NextResponse.json({
    totalUsers,
    activeUsers,
    suspendedUsers,
    totalFiles,
    totalFolders,
    totalStorageBytes: Number(fileSum._sum.sizeBytes ?? 0),
    totalAccounts: accounts.length,
    providerStats,
    recentLogs,
  });
}
