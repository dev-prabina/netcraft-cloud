export type ProviderType = 'CLOUDINARY' | 'GOOGLE_DRIVE' | 'DROPBOX' | 'ONEDRIVE';

export interface ProviderQuota {
  totalBytes: number | null; // null if provider does not expose a hard quota
  usedBytes: number | null;
  availableBytes: number | null;
  accountIdentifier?: string;
}

export interface UploadResult {
  providerFileId: string;
  resourceType: string;
  secureUrl: string | null;
  sizeBytes: number;
  checksum?: string;
}

export interface ProviderCapabilities {
  supportsDirectUrl: boolean;
  supportsServerSideCopy: boolean;
  supportsQuota: boolean;
  supportsResumableUpload: boolean;
  maxSingleUploadBytes: number | null;
}

export interface StorageProviderAdapter {
  readonly provider: ProviderType;
  readonly capabilities: ProviderCapabilities;

  testConnection(): Promise<{ ok: boolean; error?: string; accountIdentifier?: string }>;
  getQuota(): Promise<ProviderQuota>;
  uploadFile(params: {
    buffer: Buffer;
    filename: string;
    mimeType: string;
    folderPath: string;
    providerFolderId?: string | null;
  }): Promise<UploadResult>;
  deleteFile(providerFileId: string, resourceType?: string): Promise<void>;
  renameFile(
    providerFileId: string,
    newName: string,
    resourceType?: string
  ): Promise<{ providerFileId: string; secureUrl?: string | null }>;
  getDownloadStream(providerFileId: string, resourceType?: string): Promise<{
    stream: ReadableStream<Uint8Array> | NodeJS.ReadableStream;
    contentType?: string;
    contentLength?: number;
  }>;
  getDirectDownloadUrl?(providerFileId: string, resourceType?: string): string | null;
}
