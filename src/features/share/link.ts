import {
  deriveKeyFromPassword,
  deriveKeyFromSecret,
  fromBase64Url,
  randomBytes,
  toBase64Url,
} from "@/lib/crypto";

/**
 * Share links put the decryption key in the URL fragment (after "#"), which
 * browsers never send to a server: https://host/s/#<id>.<key>
 * The relay stores only encrypted pieces and an encrypted manifest.
 */

export const SHARE_PIECE_SIZE = 19 * 1024 * 1024; // Telegram Bot API downloads files up to 20 MB
export const EXPIRY_DAYS = [1, 7, 30] as const;
export type ExpiryDays = (typeof EXPIRY_DAYS)[number];
export const DOWNLOAD_LIMITS = [null, 1, 10] as const;

export interface ShareSecret {
  id: string;
  key: Uint8Array;
}

export function newShareSecret(): ShareSecret {
  return { id: toBase64Url(randomBytes(16)), key: randomBytes(32) };
}

export function shareFragment(secret: ShareSecret): string {
  return `${secret.id}.${toBase64Url(secret.key)}`;
}

export function parseShareFragment(fragment: string): ShareSecret | null {
  const clean = fragment.replace(/^#/, "").trim();
  const m = /^([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(clean);
  if (!m?.[1] || !m[2]) return null;
  const key = fromBase64Url(m[2]);
  return key.byteLength === 32 ? { id: m[1], key } : null;
}

export function shareUrl(origin: string, secret: ShareSecret): string {
  return `${origin.replace(/\/$/, "")}/s/#${shareFragment(secret)}`;
}

/**
 * The content key. With a password, the link alone is not enough: the key
 * mixes the link secret with a slow hash of the password.
 */
export async function shareContentKey(secret: ShareSecret, password?: string): Promise<CryptoKey> {
  if (!password) return deriveKeyFromSecret(secret.key, "shinduk-share-v1");
  const pw = await deriveKeyFromPassword(
    password,
    new TextEncoder().encode(`shinduk-share:${secret.id}`),
    200_000,
  );
  // Bind the password key to the link secret: encrypt the link secret with it and derive from the result.
  const iv = new Uint8Array(12);
  const mixed = new Uint8Array(
    await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv }, pw, new Uint8Array(secret.key)),
  );
  return deriveKeyFromSecret(mixed, "shinduk-share-v1-pw");
}

export interface ShareManifest {
  name: string;
  size: number;
  mime: string;
  pieces: number;
  chunkSize: number;
  createdAt: number;
}

export function pieceCount(encryptedSize: number): number {
  return Math.max(1, Math.ceil(encryptedSize / SHARE_PIECE_SIZE));
}

export function expiryTime(days: ExpiryDays, now = Date.now()): number {
  return now + days * 86_400_000;
}
