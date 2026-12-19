import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getClientIp, getSession } from '@/lib/auth';
import { encryptSecret, hashPassword, maskSecret } from '@/lib/crypto';
import { generateTotpQrDataUrl, generateTotpSecret, getTotpUri } from '@/lib/totp';
import { CloudinaryAdapter } from '@/lib/providers/cloudinary';
import { recordAudit } from '@/lib/audit';

const createUserSchema = z.object({
  username: z.string().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/),
  password: z.string().min(8).max(128),
  storageQuotaGb: z.number().min(1).max(10000).default(10),
  maxFileSizeMb: z.number().min(1).max(10240).default(100),
  allowedFileTypes: z.string().default('*'),
  expiresAt: z.string().optional().nullable(),
  cloudinary: z
    .object({
      name: z.string().default('Primary Cloudinary'),
      cloudName: z.string().min(1),
      apiKey: z.string().min(1),
      apiSecret: z.string().min(1),
    })
    .optional(),
});

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const search = req.nextUrl.searchParams.get('q')?.trim() || '';
  const statusFilter = req.nextUrl.searchParams.get('status') || '';

  const users = await prisma.user.findMany({
    where: {
      role: 'USER',
      ...(search ? { username: { contains: search } } : {}),
      ...(statusFilter ? { status: statusFilter } : {}),
    },
    orderBy: { createdAt: 'desc' },
    include: {
      _count: { select: { files: true, folders: true, storageAccounts: true, sessions: true } },
      files: { select: { sizeBytes: true } },
      storageAccounts: {
        select: {
          id: true,
          provider: true,
          name: true,
          status: true,
          accountIdentifier: true,
          isDefault: true,
          quotaUsedBytes: true,
          quotaTotalBytes: true,
          lastSyncedAt: true,
        },
      },
    },
  });

  const formatted = users.map((u) => {
    const usedBytes = u.files.reduce((acc, f) => acc + Number(f.sizeBytes), 0);
    return {
      id: u.id,
      username: u.username,
      status: u.status,
      totpEnabled: u.totpEnabled,
      totpVerified: u.totpVerified,
      mustChangePassword: u.mustChangePassword,
      storageQuotaBytes: Number(u.storageQuotaBytes),
      maxFileSizeBytes: Number(u.maxFileSizeBytes),
      allowedFileTypes: u.allowedFileTypes,
      usedBytes,
      fileCount: u._count.files,
      folderCount: u._count.folders,
      accountCount: u._count.storageAccounts,
      lastLoginAt: u.lastLoginAt,
      expiresAt: u.expiresAt,
      createdAt: u.createdAt,
      storageAccounts: u.storageAccounts.map((a) => ({
        ...a,
        quotaUsedBytes: a.quotaUsedBytes ? Number(a.quotaUsedBytes) : null,
        quotaTotalBytes: a.quotaTotalBytes ? Number(a.quotaTotalBytes) : null,
      })),
    };
  });

  return NextResponse.json({ users: formatted });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json();
  const parsed = createUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const existing = await prisma.user.findUnique({ where: { username: data.username } });
  if (existing) {
    return NextResponse.json({ error: 'Username already exists' }, { status: 409 });
  }

  // Optional Cloudinary credential validation
  let cloudinaryStatus = 'CONNECTED';
  let cloudinaryQuota = { totalBytes: null as number | null, usedBytes: null as number | null, availableBytes: null as number | null };
  if (data.cloudinary) {
    const adapter = new CloudinaryAdapter({
      cloudName: data.cloudinary.cloudName,
      apiKey: data.cloudinary.apiKey,
      apiSecret: data.cloudinary.apiSecret,
    });
    const test = await adapter.testConnection();
    if (!test.ok) {
      return NextResponse.json(
        { error: `Cloudinary validation failed: ${test.error}` },
        { status: 400 }
      );
    }
    cloudinaryQuota = await adapter.getQuota();
    cloudinaryStatus = 'CONNECTED';
  }

  const passwordHash = await hashPassword(data.password);
  const totpSecret = generateTotpSecret();
  const encryptedTotp = encryptSecret(totpSecret);
  const totpUri = getTotpUri(data.username, totpSecret);
  const qrDataUrl = await generateTotpQrDataUrl(totpUri);

  const user = await prisma.user.create({
    data: {
      username: data.username,
      passwordHash,
      role: 'USER',
      status: 'ACTIVE',
      mustChangePassword: true,
      totpSecret: encryptedTotp,
      totpEnabled: true,
      totpVerified: false,
      storageQuotaBytes: BigInt(data.storageQuotaGb) * BigInt(1024 * 1024 * 1024),
      maxFileSizeBytes: BigInt(data.maxFileSizeMb) * BigInt(1024 * 1024),
      allowedFileTypes: data.allowedFileTypes,
      expiresAt: data.expiresAt ? new Date(data.expiresAt) : null,
      ...(data.cloudinary
        ? {
            storageAccounts: {
              create: {
                provider: 'CLOUDINARY',
                name: data.cloudinary.name,
                accountIdentifier: data.cloudinary.cloudName,
                isDefault: true,
                status: cloudinaryStatus,
                encryptedConfig: encryptSecret(
                  JSON.stringify({
                    cloudName: data.cloudinary.cloudName,
                    apiKey: data.cloudinary.apiKey,
                    apiSecret: data.cloudinary.apiSecret,
                  })
                ),
                quotaTotalBytes:
                  cloudinaryQuota.totalBytes !== null ? BigInt(cloudinaryQuota.totalBytes) : null,
                quotaUsedBytes:
                  cloudinaryQuota.usedBytes !== null ? BigInt(cloudinaryQuota.usedBytes) : null,
                quotaAvailableBytes:
                  cloudinaryQuota.availableBytes !== null
                    ? BigInt(cloudinaryQuota.availableBytes)
                    : null,
                lastSyncedAt: new Date(),
              },
            },
          }
        : {}),
    },
  });

  await recordAudit({
    userId: user.id,
    actorId: session.id,
    action: 'USER_CREATED',
    targetType: 'USER',
    targetId: user.id,
    details: {
      username: user.username,
      hasCloudinary: Boolean(data.cloudinary),
      apiKeyMasked: data.cloudinary ? maskSecret(data.cloudinary.apiKey) : null,
    },
    ipAddress: await getClientIp(),
  });

  return NextResponse.json({
    user: {
      id: user.id,
      username: user.username,
      status: user.status,
    },
    totp: {
      secret: totpSecret,
      uri: totpUri,
      qrDataUrl,
    },
  });
}
