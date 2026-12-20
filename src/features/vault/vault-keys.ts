import type { VaultKeys } from "@/features/library";
import {
  deriveKeyFromPassword,
  deriveKeyFromSecret,
  fromBase64Url,
  fromRecoveryCode,
  generateKey,
  randomBytes,
  toBase64Url,
  toRecoveryCode,
  unwrapKey,
  wrapKey,
} from "@/lib/crypto";

/**
 * Vault key handling (ADR 0008). The vault key is random and never stored in
 * the clear: one copy is wrapped by the password, one by the recovery key.
 * Pure functions over WebCrypto, so they are unit-tested in Node.
 */

export const VAULT_ITERATIONS = 600_000;
const RECOVERY_INFO = "shinduk-vault-recovery-v1";
export const MIN_PASSWORD = 8;

export interface NewVault {
  keys: VaultKeys;
  key: CryptoKey;
  /** Shown once; the only way back in if the password is forgotten. */
  recoveryCode: string;
}

export async function createVaultKeys(password: string, iterations = VAULT_ITERATIONS): Promise<NewVault> {
  if (password.length < MIN_PASSWORD) throw new Error("password-short");
  const key = await generateKey();
  const salt = randomBytes(16);
  const recovery = randomBytes(20);
  const byPassword = await wrapKey(key, await deriveKeyFromPassword(password, salt, iterations));
  const byRecovery = await wrapKey(key, await deriveKeyFromSecret(recovery, RECOVERY_INFO, salt));
  return {
    key,
    recoveryCode: toRecoveryCode(recovery),
    keys: { salt: toBase64Url(salt), iterations, byPassword, byRecovery, createdAt: Date.now() },
  };
}

export async function unlockWithPassword(keys: VaultKeys, password: string): Promise<CryptoKey> {
  const wrapping = await deriveKeyFromPassword(password, fromBase64Url(keys.salt), keys.iterations);
  try {
    return await unwrapKey(keys.byPassword, wrapping);
  } catch {
    throw new Error("wrong-password");
  }
}

export async function unlockWithRecovery(keys: VaultKeys, code: string): Promise<CryptoKey> {
  let secret: Uint8Array;
  try {
    secret = fromRecoveryCode(code);
  } catch {
    throw new Error("wrong-recovery");
  }
  if (secret.length < 20) throw new Error("wrong-recovery");
  const wrapping = await deriveKeyFromSecret(secret.slice(0, 20), RECOVERY_INFO, fromBase64Url(keys.salt));
  try {
    return await unwrapKey(keys.byRecovery, wrapping);
  } catch {
    throw new Error("wrong-recovery");
  }
}

/** New password for an unlocked vault; the recovery key keeps working. */
export async function changePassword(keys: VaultKeys, key: CryptoKey, password: string): Promise<VaultKeys> {
  if (password.length < MIN_PASSWORD) throw new Error("password-short");
  const byPassword = await wrapKey(
    key,
    await deriveKeyFromPassword(password, fromBase64Url(keys.salt), keys.iterations),
  );
  return { ...keys, byPassword, passwordAt: Math.max(Date.now(), (keys.passwordAt ?? 0) + 1) };
}

/** A new recovery key for an unlocked vault; the old one stops working. */
export async function rotateRecovery(
  keys: VaultKeys,
  key: CryptoKey,
): Promise<{ keys: VaultKeys; recoveryCode: string }> {
  const recovery = randomBytes(20);
  const byRecovery = await wrapKey(
    key,
    await deriveKeyFromSecret(recovery, RECOVERY_INFO, fromBase64Url(keys.salt)),
  );
  const recoveryAt = Math.max(Date.now(), (keys.recoveryAt ?? 0) + 1);
  return { keys: { ...keys, byRecovery, recoveryAt }, recoveryCode: toRecoveryCode(recovery) };
}

/** 0 (weak) – 4 (strong); a rough guide for the meter, not a guarantee. */
export function passwordStrength(password: string): 0 | 1 | 2 | 3 | 4 {
  if (password.length < MIN_PASSWORD) return 0;
  if (/^(.)\1+$/.test(password) || /^(?:password|12345678|qwerty)/i.test(password)) return 0;
  let score = 0;
  if (password.length >= 12) score += 1;
  if (password.length >= 16) score += 1;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  if (classes >= 3) score += 1;
  if (classes === 4 || /\s/.test(password.trim())) score += 1;
  return Math.min(4, Math.max(1, score)) as 1 | 2 | 3 | 4;
}
