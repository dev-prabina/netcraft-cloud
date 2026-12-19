import type {
  ProviderCapabilities,
  ProviderQuota,
  StorageProviderAdapter,
  UploadResult,
} from './types';
import type { OAuthTokenConfig } from './google-drive';

export class OneDriveAdapter implements StorageProviderAdapter {
  readonly provider = 'ONEDRIVE' as const;
  readonly capabilities: ProviderCapabilities = {
    supportsDirectUrl: false,
    supportsServerSideCopy: true,
    supportsQuota: true,
    supportsResumableUpload: true,
    maxSingleUploadBytes: 4 * 1024 * 1024,
  };

  private config: OAuthTokenConfig;

  constructor(config: OAuthTokenConfig) {
    this.config = config;
  }

  private async getAccessToken(): Promise<string> {
    if (
      this.config.expiresAt &&
      Date.now() > this.config.expiresAt - 60_000 &&
      this.config.refreshToken &&
      process.env.ONEDRIVE_CLIENT_ID &&
      process.env.ONEDRIVE_CLIENT_SECRET
    ) {
      const res = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: process.env.ONEDRIVE_CLIENT_ID,
          client_secret: process.env.ONEDRIVE_CLIENT_SECRET,
          refresh_token: this.config.refreshToken,
          grant_type: 'refresh_token',
        }),
      });
      if (res.ok) {
        const data = await res.json();
        this.config.accessToken = data.access_token;
        this.config.expiresAt = Date.now() + (data.expires_in || 3600) * 1000;
      }
    }
    return this.config.accessToken;
  }

  async testConnection(): Promise<{ ok: boolean; error?: string; accountIdentifier?: string }> {
    try {
      const token = await this.getAccessToken();
      const res = await fetch('https://graph.microsoft.com/v1.0/me/drive', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return { ok: false, error: `OneDrive API returned ${res.status}` };
      const data = await res.json();
      return { ok: true, accountIdentifier: data.owner?.user?.displayName || this.config.email };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'OneDrive error' };
    }
  }

  async getQuota(): Promise<ProviderQuota> {
    try {
      const token = await this.getAccessToken();
      const res = await fetch('https://graph.microsoft.com/v1.0/me/drive', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return { totalBytes: null, usedBytes: null, availableBytes: null };
      const data = await res.json();
      const q = data.quota || {};
      return {
        totalBytes: typeof q.total === 'number' ? q.total : null,
        usedBytes: typeof q.used === 'number' ? q.used : null,
        availableBytes: typeof q.remaining === 'number' ? q.remaining : null,
        accountIdentifier: data.owner?.user?.displayName,
      };
    } catch {
      return { totalBytes: null, usedBytes: null, availableBytes: null };
    }
  }

  async uploadFile(params: {
    buffer: Buffer;
    filename: string;
    mimeType: string;
    folderPath: string;
  }): Promise<UploadResult> {
    const token = await this.getAccessToken();
    const cleanPath = `${params.folderPath}/${params.filename}`.replace(/^\/+/, '');
    const res = await fetch(
      `https://graph.microsoft.com/v1.0/me/drive/root:/${encodeURI(cleanPath)}:/content`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': params.mimeType,
        },
        body: new Uint8Array(params.buffer),
      }
    );
    if (!res.ok) throw new Error(`OneDrive upload failed: ${await res.text()}`);
    const data = await res.json();
    return {
      providerFileId: data.id,
      resourceType: 'onedrive',
      secureUrl: null,
      sizeBytes: data.size ?? params.buffer.length,
    };
  }

  async deleteFile(providerFileId: string): Promise<void> {
    const token = await this.getAccessToken();
    await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${providerFileId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  async renameFile(providerFileId: string, newName: string) {
    const token = await this.getAccessToken();
    const res = await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${providerFileId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: newName }),
    });
    if (!res.ok) throw new Error(`OneDrive rename failed: ${res.status}`);
    return { providerFileId, secureUrl: null };
  }

  async getDownloadStream(providerFileId: string) {
    const token = await this.getAccessToken();
    const res = await fetch(
      `https://graph.microsoft.com/v1.0/me/drive/items/${providerFileId}/content`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok || !res.body) throw new Error(`OneDrive download failed: ${res.status}`);
    return {
      stream: res.body,
      contentType: res.headers.get('content-type') || 'application/octet-stream',
      contentLength: Number(res.headers.get('content-length') || 0) || undefined,
    };
  }
}
