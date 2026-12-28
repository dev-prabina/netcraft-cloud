import { NextRequest, NextResponse } from 'next/server';
import { SignJWT } from 'jose';
import { getSession } from '@/lib/auth';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.redirect(new URL('/login', req.url));
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin;
  if (!clientId) {
    return NextResponse.json(
      { error: 'Google Drive OAuth is not configured on this server (missing GOOGLE_CLIENT_ID).' },
      { status: 501 }
    );
  }

  const accountName = req.nextUrl.searchParams.get('name')?.trim() || 'Google Drive';
  const accountId = req.nextUrl.searchParams.get('accountId')?.trim() || undefined;
  const secret = new TextEncoder().encode(process.env.SESSION_SECRET);
  const state = await new SignJWT({
    userId: session.id,
    accountName,
    ...(accountId ? { accountId } : {}),
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(secret);

  const redirectUri = `${appUrl.replace(/\/+$/, '')}/api/oauth/google/callback`;
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/userinfo.email',
    access_type: 'offline',
    prompt: 'consent',
    state,
  });

  return NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
}
