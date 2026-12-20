import { NextRequest, NextResponse } from 'next/server';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const archiver = require('archiver');
import { PassThrough, Readable } from 'stream';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { getProviderAdapter, type ProviderType } from '@/lib/providers';

async function collectFolderFiles(
  userId: string,
  folderId: string,
  prefix: string
): Promise<{ path: string; file: Awaited<ReturnType<typeof prisma.fileItem.findMany>>[number] & { storageAccount: { provider: string; encryptedConfig: string } } }[]> {
  const [files, subfolders] = await Promise.all([
    prisma.fileItem.findMany({
      where: { userId, folderId, isTrashed: false },
      include: { storageAccount: { select: { provider: true, encryptedConfig: true } } },
    }),
    prisma.folder.findMany({
      where: { userId, parentId: folderId, isTrashed: false },
      select: { id: true, name: true },
    }),
  ]);

  const result = files.map((f) => ({
    path: `${prefix}${f.name}`,
    file: f,
  }));

  for (const sub of subfolders) {
    const subFiles = await collectFolderFiles(userId, sub.id, `${prefix}${sub.name}/`);
    result.push(...subFiles);
  }

  return result;
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await context.params;
  const folder = await prisma.folder.findFirst({
    where: { id, userId: session.id, isTrashed: false },
  });
  if (!folder) {
    return NextResponse.json({ error: 'Folder not found' }, { status: 404 });
  }

  const entries = await collectFolderFiles(session.id, folder.id, '');
  const archive = archiver('zip', { zlib: { level: 6 } });
  const passThrough = new PassThrough();
  archive.pipe(passThrough);

  // Stream files into archive with bounded parallel fetches (concurrency = 4)
  (async () => {
    try {
      const CONCURRENCY = 4;
      for (let i = 0; i < entries.length; i += CONCURRENCY) {
        const batch = entries.slice(i, i + CONCURRENCY);
        const streams = await Promise.all(
          batch.map(async (entry) => {
            const adapter = getProviderAdapter(
              entry.file.storageAccount.provider as ProviderType,
              entry.file.storageAccount.encryptedConfig
            );
            const { stream } = await adapter.getDownloadStream(
              entry.file.providerFileId,
              entry.file.resourceType
            );
            return {
              name: entry.path,
              nodeStream: Readable.fromWeb(stream as import('stream/web').ReadableStream),
            };
          })
        );
        for (const item of streams) {
          archive.append(item.nodeStream, { name: item.name });
        }
      }
      await archive.finalize();
    } catch (err) {
      archive.destroy(err instanceof Error ? err : new Error('ZIP creation failed'));
    }
  })();

  const webStream = Readable.toWeb(passThrough) as ReadableStream<Uint8Array>;
  return new NextResponse(webStream, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${encodeURIComponent(folder.name)}.zip"`,
    },
  });
}
