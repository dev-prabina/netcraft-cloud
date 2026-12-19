import type {
  ProviderCapabilities,
  ProviderQuota,
  StorageProviderAdapter,
  UploadResult,
} from './types';
import type { OAuthTokenConfig } from './google-drive';

export class DropboxAdapter implements StorageProviderAdapter {
  readonly provider = 'DROPBOX' as const;
  readonly capabilities: ProviderCapabilities = {
    supportsDirectUrl: false,
    supportsServerSideCopy: true,
    supportsQuota: true,
    supportsResumableUpload: true,
    maxSingleUploadBytes: 150 * 1024 * 1024,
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
      process.env.DROPBOX_CLIENT_ID &&
      process.env.DROPBOX_CLIENT_SECRET
    ) {
      const res = await fetch('https://api.dropbox.com/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: this.config.refreshToken,
          client_id: process.env.DROPBOX_CLIENT_ID,
          client_secret: process.env.DROPBOX_CLIENT_SECRET,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        this.config.accessToken = data.access_token;
        this.config.expiresAt = Date.now() + (data.expires_in || 14400) * 1000;
      }
    }
    return this.config.accessToken;
  }

  async testConnection(): Promise<{ ok: boolean; error?: string; accountIdentifier?: string }> {
    try {
      const token = await this.getAccessToken();
      const res = await fetch('https://api.dropboxapi.com/2/users/get_current_account', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return { ok: false, error: `Dropbox API returned ${res.status}` };
      const data = await res.json();
      return { ok: true, accountIdentifier: data.email || this.config.email };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Dropbox error' };
    }
  }

  async getQuota(): Promise<ProviderQuota> {
    try {
      const token = await this.getAccessToken();
      const res = await fetch('https://api.dropboxapi.com/2/users/get_space_usage', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return { totalBytes: null, usedBytes: null, availableBytes: null };
      const data = await res.json();
      const used = typeof data.used === 'number' ? data.used : null;
      const allocated =
        typeof data.allocation?.allocated === 'number' ? data.allocation.allocated : null;
      const available = used !== null && allocated !== null ? Math.max(0, allocated - used) : null;
      return {
        totalBytes: allocated,
        usedBytes: used,
        availableBytes: available,
        accountIdentifier: this.config.email,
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
    const dropboxPath = `/${params.folderPath.replace(/^\/+/, '')}/${params.filename}`.replace(
      /\/+/g,
      '/'
    );
    const res = await fetch('https://content.dropboxapi.com/2/files/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Dropbox-API-Arg': JSON.stringify({
          path: dropboxPath,
          mode: 'add',
          autorename: true,
        }),
        'Content-Type': 'application/octet-stream',
      },
      body: new Uint8Array(params.buffer),
    });
    if (!res.ok) throw new Error(`Dropbox upload failed: ${await res.text()}`);
    const data = await res.json();
    return {
      providerFileId: data.id || data.path_lower,
      resourceType: 'dropbox',
      secureUrl: null,
      sizeBytes: data.size ?? params.buffer.length,
      checksum: data.content_hash,
    };
  }

  async deleteFile(providerFileId: string): Promise<void> {
    const token = await this.getAccessToken();
    await fetch('https://api.dropboxapi.com/2/files/delete_v2', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: providerFileId }),
    });
  }

  async renameFile(providerFileId: string, newName: string) {
    const token = await this.getAccessToken();
    const parts = providerFileId.split('/');
    parts.pop();
    const toPath = `${parts.join('/')}/${newName}`.replace(/\/+/g, '/');
    const res = await fetch('https://api.dropboxapi.com/2/files/move_v2', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from_path: providerFileId, to_path: toPath, autorename: true }),
    });
    if (!res.ok) throw new Error(`Dropbox rename failed: ${res.status}`);
    const data = await res.json();
    return { providerFileId: data.metadata?.id || toPath, secureUrl: null };
  }

  async getDownloadStream(providerFileId: string) {
    const token = await this.getAccessToken();
    const res = await fetch('https://content.dropboxapi.com/2/files/download', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Dropbox-API-Arg': JSON.stringify({ path: providerFileId }),
      },
    });
    if (!res.ok || !res.body) throw new Error(`Dropbox download failed: ${res.status}`);
    return {
      stream: res.body,
      contentType: 'application/octet-stream',
      contentLength: Number(res.headers.get('content-length') || 0) || undefined,
    };
  }
}
