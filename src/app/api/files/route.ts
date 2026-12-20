import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getClientIp, getSession } from '@/lib/auth';
import { decryptSecret } from '@/lib/crypto';
import { recordAudit } from '@/lib/audit';

const createFolderSchema = z.object({
  name: z.string().min(1).max(120),
  parentId: z.string().nullable().optional(),
  storageAccountId: z.string().optional(),
});

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const sp = req.nextUrl.searchParams;
  const view = sp.get('view') || 'all'; // all | recent | starred | trash
  const folderId = sp.get('folderId') || null;
  const accountId = sp.get('accountId') || null;
  const provider = sp.get('provider') || null;
  const q = sp.get('q')?.trim() || '';
  const sortBy = sp.get('sortBy') || 'name'; // name | size | date | type
  const sortDir = sp.get('sortDir') === 'desc' ? 'desc' : 'asc';

  const isTrash = view === 'trash';

  // Build folder query
  const folderWhere: Record<string, unknown> = {
    userId: session.id,
    isTrashed: isTrash,
  };
  if (view === 'all' && !q) {
    folderWhere.parentId = folderId;
  }
  if (accountId) folderWhere.storageAccountId = accountId;
  if (q) folderWhere.name = { contains: q };

  // Build file query
  const fileWhere: Record<string, unknown> = {
    userId: session.id,
    isTrashed: isTrash,
  };
  if (view === 'all' && !q) {
    fileWhere.folderId = folderId;
  }
  if (view === 'starred') {
    fileWhere.isStarred = true;
  }
  if (accountId) fileWhere.storageAccountId = accountId;
  if (provider) {
    fileWhere.storageAccount = { provider };
  }
  if (q) {
    fileWhere.OR = [{ name: { contains: q } }, { extension: { contains: q } }];
  }

  const orderBy =
    sortBy === 'size'
      ? { sizeBytes: sortDir as 'asc' | 'desc' }
      : sortBy === 'date'
        ? { updatedAt: sortDir as 'asc' | 'desc' }
        : sortBy === 'type'
          ? { extension: sortDir as 'asc' | 'desc' }
          : { name: sortDir as 'asc' | 'desc' };

  const [folders, files, currentFolder] = await Promise.all([
    view === 'recent' || view === 'starred'
      ? Promise.resolve([])
      : prisma.folder.findMany({
          where: folderWhere,
          orderBy: { name: 'asc' },
          include: {
            storageAccount: { select: { id: true, name: true, provider: true } },
            _count: { select: { files: true, children: true } },
          },
        }),
    prisma.fileItem.findMany({
      where: fileWhere,
      orderBy: view === 'recent' ? { updatedAt: 'desc' } : orderBy,
      take: view === 'recent' ? 50 : 200,
      include: {
        storageAccount: { select: { id: true, name: true, provider: true } },
      },
    }),
    folderId
      ? prisma.folder.findFirst({
          where: { id: folderId, userId: session.id },
          select: { id: true, name: true, parentId: true },
        })
      : Promise.resolve(null),
  ]);

  return NextResponse.json({
    currentFolder,
    folders,
    files: files.map((f) => ({
      ...f,
      sizeBytes: Number(f.sizeBytes),
    })),
  });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const parsed = createFolderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid folder name' }, { status: 400 });
  }

  let accountId = parsed.data.storageAccountId;
  if (!accountId) {
    const def = await prisma.storageAccount.findFirst({
      where: { userId: session.id },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    if (!def) {
      return NextResponse.json(
        { error: 'No storage account connected. Connect a storage account first.' },
        { status: 400 }
      );
    }
    accountId = def.id;
  }

  const account = await prisma.storageAccount.findFirst({
    where: { id: accountId, userId: session.id },
  });
  if (!account) {
    return NextResponse.json({ error: 'Storage account not found' }, { status: 404 });
  }

  let providerFolderId: string | null = null;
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
    if (parsed.data.parentId) {
      const parentFolder = await prisma.folder.findFirst({
        where: { id: parsed.data.parentId, userId: session.id },
        select: { providerFolderId: true },
      });
      if (parentFolder?.providerFolderId) {
        parentDriveId = parentFolder.providerFolderId;
      }
    }

    const driveRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: parsed.data.name.trim(),
        mimeType: 'application/vnd.google-apps.folder',
        ...(parentDriveId ? { parents: [parentDriveId] } : {}),
      }),
    });

    if (!driveRes.ok) {
      return NextResponse.json(
        { error: `Google Drive folder creation failed (${driveRes.status})` },
        { status: 400 }
      );
    }
    const driveData = await driveRes.json();
    providerFolderId = String(driveData.id);
  }

  const folder = await prisma.folder.create({
    data: {
      userId: session.id,
      storageAccountId: accountId,
      parentId: parsed.data.parentId ?? null,
      name: parsed.data.name.trim(),
      providerFolderId,
    },
    include: {
      storageAccount: { select: { id: true, name: true, provider: true } },
    },
  });

  await recordAudit({
    userId: session.id,
    actorId: session.id,
    action: 'FOLDER_CREATED',
    targetType: 'FOLDER',
    targetId: folder.id,
    details: { name: folder.name },
    ipAddress: await getClientIp(),
  });

  return NextResponse.json({ folder });
}
