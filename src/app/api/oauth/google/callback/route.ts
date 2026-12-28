import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose';
import { prisma } from '@/lib/prisma';
import { decryptSecret, encryptSecret } from '@/lib/crypto';
import { getClientIp } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { GoogleDriveAdapter } from '@/lib/providers/google-drive';
import { syncGoogleDriveAccount } from '@/lib/google-drive-sync';

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const oauthError = req.nextUrl.searchParams.get('error');
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/+$/, '');

  if (oauthError || !code || !state) {
    return NextResponse.redirect(
      `${appUrl}/explorer?oauth_error=${encodeURIComponent(oauthError || 'Missing OAuth code')}`
    );
  }

  try {
    const secret = new TextEncoder().encode(process.env.SESSION_SECRET);
    const { payload } = await jwtVerify(state, secret);
    const userId = String(payload.userId);
    const accountName = String(payload.accountName || 'Google Drive');
    const existingAccountId = payload.accountId ? String(payload.accountId) : null;

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      throw new Error('Google OAuth client credentials not configured');
    }

    const redirectUri = `${appUrl}/api/oauth/google/callback`;
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    if (!tokenRes.ok) {
      throw new Error(`Token exchange failed (${tokenRes.status})`);
    }
    const tokens = await tokenRes.json();

    const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    const userInfo = userRes.ok ? await userRes.json() : {};
    const email = userInfo.email ? String(userInfo.email) : undefined;

    const oauthConfig = {
      accessToken: String(tokens.access_token),
      refreshToken: tokens.refresh_token ? String(tokens.refresh_token) : undefined,
      expiresAt: Date.now() + Number(tokens.expires_in || 3600) * 1000,
      email,
    };

    const adapter = new GoogleDriveAdapter(oauthConfig);
    const quota = await adapter.getQuota();

    let account;
    if (existingAccountId) {
      const existing = await prisma.storageAccount.findFirst({
        where: { id: existingAccountId, userId },
      });
      if (existing) {
        if (!oauthConfig.refreshToken) {
          try {
            const prev = JSON.parse(decryptSecret(existing.encryptedConfig));
            if (prev.refreshToken) oauthConfig.refreshToken = prev.refreshToken;
          } catch {
            // ignore
          }
        }
        account = await prisma.storageAccount.update({
          where: { id: existing.id },
          data: {
            status: 'CONNECTED',
            lastError: null,
            accountIdentifier: email || quota.accountIdentifier || existing.accountIdentifier,
            encryptedConfig: encryptSecret(JSON.stringify(oauthConfig)),
            quotaTotalBytes: quota.totalBytes !== null ? BigInt(quota.totalBytes) : null,
            quotaUsedBytes: quota.usedBytes !== null ? BigInt(quota.usedBytes) : null,
            quotaAvailableBytes:
              quota.availableBytes !== null ? BigInt(quota.availableBytes) : null,
            lastSyncedAt: new Date(),
          },
        });
      }
    }

    if (!account) {
      const existingCount = await prisma.storageAccount.count({ where: { userId } });
      account = await prisma.storageAccount.create({
        data: {
          userId,
          provider: 'GOOGLE_DRIVE',
          name: accountName,
          accountIdentifier: email || quota.accountIdentifier || null,
          isDefault: existingCount === 0,
          status: 'CONNECTED',
          encryptedConfig: encryptSecret(JSON.stringify(oauthConfig)),
          quotaTotalBytes: quota.totalBytes !== null ? BigInt(quota.totalBytes) : null,
          quotaUsedBytes: quota.usedBytes !== null ? BigInt(quota.usedBytes) : null,
          quotaAvailableBytes:
            quota.availableBytes !== null ? BigInt(quota.availableBytes) : null,
          lastSyncedAt: new Date(),
        },
      });
    }

    // Sync existing Google Drive files & folders into NetCraft Cloud
    await syncGoogleDriveAccount(account.id, userId).catch(() => {});

    await recordAudit({
      userId,
      actorId: userId,
      action: 'GOOGLE_DRIVE_CONNECTED',
      targetType: 'STORAGE_ACCOUNT',
      targetId: account.id,
      details: { email },
      ipAddress: await getClientIp(),
    });

    return NextResponse.redirect(`${appUrl}/explorer?connected=google_drive`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Google Drive OAuth failed';
    return NextResponse.redirect(`${appUrl}/explorer?oauth_error=${encodeURIComponent(msg)}`);
  }
}
