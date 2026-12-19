import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getClientIp, getSession } from '@/lib/auth';
import { encryptSecret } from '@/lib/crypto';
import { getProviderAdapter, type ProviderType } from '@/lib/providers';
import { recordAudit } from '@/lib/audit';

const createAccountSchema = z.object({
  provider: z.enum(['CLOUDINARY', 'GOOGLE_DRIVE', 'DROPBOX', 'ONEDRIVE']),
  name: z.string().min(1).max(60),
  isDefault: z.boolean().optional(),
  // Cloudinary fields
  cloudName: z.string().optional(),
  apiKey: z.string().optional(),
  apiSecret: z.string().optional(),
  // OAuth fields
  accessToken: z.string().optional(),
  refreshToken: z.string().optional(),
  email: z.string().optional(),
});

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const accounts = await prisma.storageAccount.findMany({
    where: { userId: session.id },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    include: {
      _count: { select: { files: true, folders: true } },
    },
  });

  return NextResponse.json({
    accounts: accounts.map((a) => ({
      id: a.id,
      provider: a.provider,
      name: a.name,
      accountIdentifier: a.accountIdentifier,
      isDefault: a.isDefault,
      status: a.status,
      quotaTotalBytes: a.quotaTotalBytes !== null ? Number(a.quotaTotalBytes) : null,
      quotaUsedBytes: a.quotaUsedBytes !== null ? Number(a.quotaUsedBytes) : null,
      quotaAvailableBytes: a.quotaAvailableBytes !== null ? Number(a.quotaAvailableBytes) : null,
      lastSyncedAt: a.lastSyncedAt,
      lastError: a.lastError,
      fileCount: a._count.files,
      folderCount: a._count.folders,
    })),
  });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json(
      { error: 'Forbidden: Only administrators can configure cloud storage credentials.' },
      { status: 403 }
    );
  }

  const body = await req.json();
  const targetUserId = body.userId || session.id;
  const parsed = createAccountSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid storage account payload' }, { status: 400 });
  }

  const data = parsed.data;
  let configPayload: Record<string, unknown> = {};

  if (data.provider === 'CLOUDINARY') {
    if (!data.cloudName || !data.apiKey || !data.apiSecret) {
      return NextResponse.json(
        { error: 'Cloud Name, API Key, and API Secret are required for Cloudinary' },
        { status: 400 }
      );
    }
    configPayload = {
      cloudName: data.cloudName.trim(),
      apiKey: data.apiKey.trim(),
      apiSecret: data.apiSecret.trim(),
    };
  } else {
    if (!data.accessToken) {
      return NextResponse.json(
        { error: `Access token is required for ${data.provider}` },
        { status: 400 }
      );
    }
    configPayload = {
      accessToken: data.accessToken.trim(),
      refreshToken: data.refreshToken?.trim(),
      email: data.email?.trim(),
    };
  }

  const encryptedConfig = encryptSecret(JSON.stringify(configPayload));
  const adapter = getProviderAdapter(data.provider as ProviderType, encryptedConfig);
  const test = await adapter.testConnection();

  if (!test.ok) {
    return NextResponse.json(
      { error: `Connection test failed: ${test.error}` },
      { status: 400 }
    );
  }

  const quota = await adapter.getQuota();
  const existingCount = await prisma.storageAccount.count({ where: { userId: targetUserId } });
  const shouldBeDefault = data.isDefault || existingCount === 0;

  if (shouldBeDefault) {
    await prisma.storageAccount.updateMany({
      where: { userId: targetUserId },
      data: { isDefault: false },
    });
  }

  const account = await prisma.storageAccount.create({
    data: {
      userId: targetUserId,
      provider: data.provider,
      name: data.name,
      accountIdentifier: quota.accountIdentifier || test.accountIdentifier || null,
      isDefault: shouldBeDefault,
      status: 'CONNECTED',
      encryptedConfig,
      quotaTotalBytes: quota.totalBytes !== null ? BigInt(quota.totalBytes) : null,
      quotaUsedBytes: quota.usedBytes !== null ? BigInt(quota.usedBytes) : null,
      quotaAvailableBytes: quota.availableBytes !== null ? BigInt(quota.availableBytes) : null,
      lastSyncedAt: new Date(),
    },
  });

  await recordAudit({
    userId: session.id,
    actorId: session.id,
    action: 'STORAGE_ACCOUNT_CONNECTED',
    targetType: 'STORAGE_ACCOUNT',
    targetId: account.id,
    details: { provider: data.provider, name: data.name },
    ipAddress: await getClientIp(),
  });

  return NextResponse.json({
    account: {
      id: account.id,
      provider: account.provider,
      name: account.name,
      accountIdentifier: account.accountIdentifier,
      isDefault: account.isDefault,
      status: account.status,
      quotaTotalBytes: account.quotaTotalBytes !== null ? Number(account.quotaTotalBytes) : null,
      quotaUsedBytes: account.quotaUsedBytes !== null ? Number(account.quotaUsedBytes) : null,
      quotaAvailableBytes:
        account.quotaAvailableBytes !== null ? Number(account.quotaAvailableBytes) : null,
      lastSyncedAt: account.lastSyncedAt,
    },
  });
}
