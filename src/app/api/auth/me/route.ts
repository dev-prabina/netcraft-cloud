import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({
    id: session.id,
    username: session.username,
    role: session.role,
    mustChangePassword: session.mustChangePassword,
    totpEnabled: session.totpEnabled,
    totpVerified: session.totpVerified,
    storageQuotaBytes: Number(session.storageQuotaBytes),
    maxFileSizeBytes: Number(session.maxFileSizeBytes),
    allowedFileTypes: session.allowedFileTypes,
  });
}
