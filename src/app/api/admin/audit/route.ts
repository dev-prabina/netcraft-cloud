import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const page = Math.max(1, Number(req.nextUrl.searchParams.get('page') || 1));
  const limit = Math.min(100, Math.max(10, Number(req.nextUrl.searchParams.get('limit') || 25)));
  const action = req.nextUrl.searchParams.get('action')?.trim() || '';
  const q = req.nextUrl.searchParams.get('q')?.trim() || '';

  const where = {
    ...(action ? { action: { contains: action } } : {}),
    ...(q
      ? {
          OR: [
            { action: { contains: q } },
            { details: { contains: q } },
            { user: { username: { contains: q } } },
          ],
        }
      : {}),
  };

  const [total, logs] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      include: { user: { select: { username: true } } },
    }),
  ]);

  return NextResponse.json({
    total,
    page,
    limit,
    logs,
  });
}
