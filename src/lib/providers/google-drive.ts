import type {
  ProviderCapabilities,
  ProviderQuota,
  StorageProviderAdapter,
  UploadResult,
} from './types';

export interface OAuthTokenConfig {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  email?: string;
}

export class GoogleDriveAdapter implements StorageProviderAdapter {
  readonly provider = 'GOOGLE_DRIVE' as const;
  readonly capabilities: ProviderCapabilities = {
    supportsDirectUrl: false,
    supportsServerSideCopy: true,
    supportsQuota: true,
    supportsResumableUpload: true,
    maxSingleUploadBytes: 5 * 1024 * 1024 * 1024, // 5 TB max file size on Drive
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
      process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET
    ) {
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: process.env.GOOGLE_CLIENT_ID,
          client_secret: process.env.GOOGLE_CLIENT_SECRET,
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
      const res = await fetch(
        'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)',
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) {
        return { ok: false, error: `Google Drive API returned ${res.status}` };
      }
      const data = await res.json();
      return { ok: true, accountIdentifier: data.user?.emailAddress || this.config.email };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Google Drive error' };
    }
  }

  async getQuota(): Promise<ProviderQuota> {
    try {
      const token = await this.getAccessToken();
      const res = await fetch(
        'https://www.googleapis.com/drive/v3/about?fields=storageQuota,user(emailAddress)',
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) {
        return { totalBytes: null, usedBytes: null, availableBytes: null };
      }
      const data = await res.json();
      const limit = data.storageQuota?.limit ? Number(data.storageQuota.limit) : null;
      const usage = data.storageQuota?.usage ? Number(data.storageQuota.usage) : null;
      const available = limit !== null && usage !== null ? Math.max(0, limit - usage) : null;
      return {
        totalBytes: limit,
        usedBytes: usage,
        availableBytes: available,
        accountIdentifier: data.user?.emailAddress,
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
    providerFolderId?: string | null;
  }): Promise<UploadResult> {
    const token = await this.getAccessToken();
    const metadata: Record<string, unknown> = {
      name: params.filename,
      mimeType: params.mimeType,
    };
    if (params.providerFolderId) {
      metadata.parents = [params.providerFolderId];
    }

    const boundary = `netcraft_${Date.now()}`;
    const metaPart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`;
    const fileHeader = `--${boundary}\r\nContent-Type: ${params.mimeType}\r\n\r\n`;
    const footer = `\r\n--${boundary}--`;

    const body = Buffer.concat([
      Buffer.from(metaPart, 'utf8'),
      Buffer.from(fileHeader, 'utf8'),
      params.buffer,
      Buffer.from(footer, 'utf8'),
    ]);

    const res = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,size,md5Checksum',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      }
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Google Drive upload failed: ${errText}`);
    }

    const data = await res.json();
    return {
      providerFileId: data.id,
      resourceType: 'drive',
      secureUrl: null,
      sizeBytes: Number(data.size || params.buffer.length),
      checksum: data.md5Checksum,
    };
  }

  async deleteFile(providerFileId: string): Promise<void> {
    const token = await this.getAccessToken();
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${providerFileId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(`Google Drive delete failed: ${res.status}`);
    }
  }

  async renameFile(providerFileId: string, newName: string) {
    const token = await this.getAccessToken();
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${providerFileId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: newName }),
    });
    if (!res.ok) throw new Error(`Google Drive rename failed: ${res.status}`);
    return { providerFileId, secureUrl: null };
  }

  async getDownloadStream(providerFileId: string) {
    const token = await this.getAccessToken();
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${providerFileId}?alt=media`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok || !res.body) {
      throw new Error(`Google Drive download failed: ${res.status}`);
    }
    return {
      stream: res.body,
      contentType: res.headers.get('content-type') || 'application/octet-stream',
      contentLength: Number(res.headers.get('content-length') || 0) || undefined,
    };
  }
}
