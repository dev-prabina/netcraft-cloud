import { v2 as cloudinary } from 'cloudinary';
import { Readable } from 'stream';
import type {
  ProviderCapabilities,
  ProviderQuota,
  StorageProviderAdapter,
  UploadResult,
} from './types';

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export class CloudinaryAdapter implements StorageProviderAdapter {
  readonly provider = 'CLOUDINARY' as const;
  readonly capabilities: ProviderCapabilities = {
    supportsDirectUrl: true,
    supportsServerSideCopy: false,
    supportsQuota: true,
    supportsResumableUpload: true,
    maxSingleUploadBytes: null, // Depends on Cloudinary plan; chunked upload supported
  };

  private config: CloudinaryConfig;

  constructor(config: CloudinaryConfig) {
    this.config = config;
  }

  private getClient() {
    cloudinary.config({
      cloud_name: this.config.cloudName.trim(),
      api_key: this.config.apiKey.trim(),
      api_secret: this.config.apiSecret.trim(),
      secure: true,
    });
    return cloudinary;
  }

  async testConnection(): Promise<{ ok: boolean; error?: string; accountIdentifier?: string }> {
    try {
      const client = this.getClient();
      const res = await client.api.ping();
      if (res.status === 'ok') {
        return { ok: true, accountIdentifier: this.config.cloudName.trim() };
      }
      return { ok: false, error: 'Unexpected ping response from Cloudinary' };
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'error' in err
            ? String((err as { error?: { message?: string } }).error?.message || 'Invalid Cloudinary credentials')
            : 'Failed to connect to Cloudinary';
      return { ok: false, error: msg };
    }
  }

  async getQuota(): Promise<ProviderQuota> {
    try {
      const client = this.getClient();
      const usage = await client.api.usage();
      const usedBytes = typeof usage.storage?.usage === 'number' ? usage.storage.usage : null;
      const limitBytes = typeof usage.storage?.limit === 'number' ? usage.storage.limit : null;
      const availableBytes =
        usedBytes !== null && limitBytes !== null ? Math.max(0, limitBytes - usedBytes) : null;

      return {
        totalBytes: limitBytes,
        usedBytes,
        availableBytes,
        accountIdentifier: this.config.cloudName,
      };
    } catch {
      return {
        totalBytes: null,
        usedBytes: null,
        availableBytes: null,
        accountIdentifier: this.config.cloudName,
      };
    }
  }

  private detectResourceType(mimeType: string): 'image' | 'video' | 'raw' {
    if (mimeType.startsWith('image/') && !mimeType.includes('svg')) return 'image';
    if (mimeType.startsWith('video/') || mimeType.startsWith('audio/')) return 'video';
    return 'raw';
  }

  async uploadFile(params: {
    buffer: Buffer;
    filename: string;
    mimeType: string;
    folderPath: string;
  }): Promise<UploadResult> {
    const client = this.getClient();
    const resourceType = this.detectResourceType(params.mimeType);
    const safeName = params.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const uniqueId = `${Date.now()}_${safeName}`;

    return new Promise((resolve, reject) => {
      const uploadStream = client.uploader.upload_stream(
        {
          folder: params.folderPath,
          public_id: uniqueId,
          resource_type: resourceType,
          use_filename: true,
          unique_filename: false,
          overwrite: false,
        },
        (error, result) => {
          if (error || !result) {
            return reject(error || new Error('Cloudinary upload failed'));
          }
          resolve({
            providerFileId: result.public_id,
            resourceType: result.resource_type || resourceType,
            secureUrl: result.secure_url,
            sizeBytes: result.bytes ?? params.buffer.length,
            checksum: result.etag,
          });
        }
      );

      Readable.from(params.buffer).pipe(uploadStream);
    });
  }

  async deleteFile(providerFileId: string, resourceType = 'raw'): Promise<void> {
    const client = this.getClient();
    await client.uploader.destroy(providerFileId, {
      resource_type: resourceType as 'image' | 'video' | 'raw',
      invalidate: true,
    });
  }

  async renameFile(
    providerFileId: string,
    newName: string,
    resourceType = 'raw'
  ): Promise<{ providerFileId: string; secureUrl?: string | null }> {
    const client = this.getClient();
    const parts = providerFileId.split('/');
    parts.pop();
    const safeNew = newName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const newPublicId = [...parts, `${Date.now()}_${safeNew}`].join('/');
    const res = await client.uploader.rename(providerFileId, newPublicId, {
      resource_type: resourceType as 'image' | 'video' | 'raw',
      overwrite: false,
    });
    return {
      providerFileId: res.public_id,
      secureUrl: res.secure_url,
    };
  }

  getDirectDownloadUrl(providerFileId: string, resourceType = 'raw'): string | null {
    const client = this.getClient();
    return client.url(providerFileId, {
      resource_type: resourceType as 'image' | 'video' | 'raw',
      secure: true,
      flags: resourceType === 'raw' ? undefined : 'attachment',
    });
  }

  async getDownloadStream(providerFileId: string, resourceType = 'raw') {
    const url = this.getDirectDownloadUrl(providerFileId, resourceType);
    if (!url) throw new Error('Could not generate Cloudinary URL');
    const res = await fetch(url);
    if (!res.ok || !res.body) {
      throw new Error(`Cloudinary download failed with status ${res.status}`);
    }
    return {
      stream: res.body,
      contentType: res.headers.get('content-type') || 'application/octet-stream',
      contentLength: Number(res.headers.get('content-length') || 0) || undefined,
    };
  }
}
