import { decryptSecret } from '../crypto';
import { CloudinaryAdapter, type CloudinaryConfig } from './cloudinary';
import { GoogleDriveAdapter, type OAuthTokenConfig } from './google-drive';
import { DropboxAdapter } from './dropbox';
import { OneDriveAdapter } from './onedrive';
import type { ProviderType, StorageProviderAdapter } from './types';

export * from './types';

export function getProviderAdapter(
  provider: ProviderType,
  encryptedConfig: string
): StorageProviderAdapter {
  const raw = decryptSecret(encryptedConfig);
  const parsed = JSON.parse(raw);

  switch (provider) {
    case 'CLOUDINARY':
      return new CloudinaryAdapter(parsed as CloudinaryConfig);
    case 'GOOGLE_DRIVE':
      return new GoogleDriveAdapter(parsed as OAuthTokenConfig);
    case 'DROPBOX':
      return new DropboxAdapter(parsed as OAuthTokenConfig);
    case 'ONEDRIVE':
      return new OneDriveAdapter(parsed as OAuthTokenConfig);
    default:
      throw new Error(`Unsupported storage provider: ${provider}`);
  }
}
