import { prisma } from './prisma';
import { decryptSecret, encryptSecret } from './crypto';

export async function getValidGoogleAccessToken(accountId: string): Promise<string> {
  const account = await prisma.storageAccount.findUnique({ where: { id: accountId } });
  if (!account) throw new Error('Storage account not found');

  const config = JSON.parse(decryptSecret(account.encryptedConfig)) as {
    accessToken: string;
    refreshToken?: string;
    expiresAt?: number;
    email?: string;
  };

  if (
    config.expiresAt &&
    Date.now() > config.expiresAt - 60_000 &&
    config.refreshToken &&
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET
  ) {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        refresh_token: config.refreshToken,
        grant_type: 'refresh_token',
      }),
    });

    if (!res.ok) {
      await prisma.storageAccount.update({
        where: { id: accountId },
        data: { status: 'EXPIRED', lastError: 'Google Drive authorization expired. Please re-authorize.' },
      });
      throw new Error('Google Drive authorization expired. Please re-authorize.');
    }

    const data = await res.json();
    config.accessToken = data.access_token;
    config.expiresAt = Date.now() + Number(data.expires_in || 3600) * 1000;

    await prisma.storageAccount.update({
      where: { id: accountId },
      data: {
        status: 'CONNECTED',
        lastError: null,
        encryptedConfig: encryptSecret(JSON.stringify(config)),
      },
    });
  }

  return config.accessToken;
}

export async function syncGoogleDriveAccount(accountId: string, userId: string): Promise<number> {
  const accessToken = await getValidGoogleAccessToken(accountId);

  const res = await fetch(
    'https://www.googleapis.com/drive/v3/files?q=trashed%3Dfalse&fields=files(id,name,mimeType,size,parents,md5Checksum)&pageSize=200',
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  if (!res.ok) {
    throw new Error(`Google Drive sync failed (${res.status})`);
  }

  const data = await res.json();
  const items = (data.files || []) as {
    id: string;
    name: string;
    mimeType: string;
    size?: string;
    parents?: string[];
    md5Checksum?: string;
  }[];

  const folderMime = 'application/vnd.google-apps.folder';
  const driveFolders = items.filter((i) => i.mimeType === folderMime);
  const driveFiles = items.filter((i) => i.mimeType !== folderMime);

  // Map Google Drive folder ID -> local MongoDB Folder ID
  const folderMap = new Map<string, string>();
  const existingFolders = await prisma.folder.findMany({
    where: { userId, storageAccountId: accountId },
    select: { id: true, providerFolderId: true },
  });
  for (const ef of existingFolders) {
    if (ef.providerFolderId) folderMap.set(ef.providerFolderId, ef.id);
  }

  for (const df of driveFolders) {
    if (!folderMap.has(df.id)) {
      const created = await prisma.folder.create({
        data: {
          userId,
          storageAccountId: accountId,
          name: df.name,
          providerFolderId: df.id,
        },
      });
      folderMap.set(df.id, created.id);
    }
  }

  // Link nested parent folders
  for (const df of driveFolders) {
    const parentDriveId = df.parents?.[0];
    const localId = folderMap.get(df.id);
    if (parentDriveId && localId && folderMap.has(parentDriveId)) {
      await prisma.folder.update({
        where: { id: localId },
        data: { parentId: folderMap.get(parentDriveId) },
      });
    }
  }

  let syncedCount = 0;
  for (const file of driveFiles) {
    const parentDriveId = file.parents?.[0];
    const folderId = parentDriveId ? folderMap.get(parentDriveId) ?? null : null;
    const ext = file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() || '' : '';

    await prisma.fileItem.upsert({
      where: {
        userId_storageAccountId_providerFileId: {
          userId,
          storageAccountId: accountId,
          providerFileId: file.id,
        },
      },
      update: {
        name: file.name,
        extension: ext,
        mimeType: file.mimeType || 'application/octet-stream',
        sizeBytes: BigInt(file.size || 0),
        folderId,
        checksum: file.md5Checksum ?? null,
      },
      create: {
        userId,
        storageAccountId: accountId,
        folderId,
        name: file.name,
        extension: ext,
        mimeType: file.mimeType || 'application/octet-stream',
        sizeBytes: BigInt(file.size || 0),
        providerFileId: file.id,
        resourceType: 'drive',
        checksum: file.md5Checksum ?? null,
      },
    });
    syncedCount += 1;
  }

  await prisma.storageAccount.update({
    where: { id: accountId },
    data: { lastSyncedAt: new Date(), status: 'CONNECTED', lastError: null },
  });

  // Remove local folders/files that were deleted directly in Google Drive
  const activeFolderIds = new Set(driveFolders.map((f) => f.id));
  const activeFileIds = new Set(driveFiles.map((f) => f.id));

  await prisma.fileItem.deleteMany({
    where: {
      userId,
      storageAccountId: accountId,
      providerFileId: { notIn: Array.from(activeFileIds) },
    },
  });

  await prisma.folder.deleteMany({
    where: {
      userId,
      storageAccountId: accountId,
      providerFolderId: { not: null, notIn: Array.from(activeFolderIds) },
    },
  });

  return syncedCount;
}
