import { generateSecret, generateURI, verifySync } from 'otplib';
import QRCode from 'qrcode';

const ISSUER = 'NetCraft Cloud';

export function generateTotpSecret(): string {
  return generateSecret();
}

export function getTotpUri(username: string, secret: string): string {
  return generateURI({
    issuer: ISSUER,
    label: username,
    secret,
  });
}

export async function generateTotpQrDataUrl(uri: string): Promise<string> {
  return QRCode.toDataURL(uri, {
    width: 240,
    margin: 2,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
}

export function verifyTotpToken(token: string, secret: string): boolean {
  try {
    const clean = token.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(clean)) return false;
    const result = verifySync({ token: clean, secret });
    return Boolean(result?.valid);
  } catch {
    return false;
  }
}
