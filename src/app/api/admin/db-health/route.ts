import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getDatabaseHealth } from '@/lib/db-guard';

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const health = await getDatabaseHealth(true);
  return NextResponse.json(health);
}
