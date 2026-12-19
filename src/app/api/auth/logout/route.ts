import { NextResponse } from 'next/server';
import { destroySession, getClientIp, getSession } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';

export async function POST() {
  const session = await getSession();
  const ip = await getClientIp();
  await destroySession();
  if (session) {
    await recordAudit({
      userId: session.id,
      actorId: session.id,
      action: 'LOGOUT',
      ipAddress: ip,
    });
  }
  return NextResponse.json({ ok: true });
}
