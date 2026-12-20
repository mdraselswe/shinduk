import {
  deriveKeyFromPassword,
  fromBase64Url,
  generateKey,
  randomBytes,
  toBase64Url,
  unwrapKey,
  wrapKey,
  type WrappedKey,
} from "@/lib/crypto";

/**
 * The PIN of the app lock. It keeps people who hold the unlocked device out of
 * Shinduk; it doesn't encrypt anything (the vault does). Only something to check
 * the PIN against is kept, on this device, never in the index backup.
 */

export const PIN_MIN = 4;
export const PIN_MAX = 12;
const ITERATIONS = 200_000;

/** Minutes away from Shinduk before it asks again. */
export const LOCK_AFTER = ["0", "1", "5", "15"] as const;
export type LockAfter = (typeof LOCK_AFTER)[number];

export interface LockRecord {
  salt: string;
  iterations: number;
  /** A random key wrapped with the PIN: it opens only with the right one. */
  check: WrappedKey;
  /** So the right number of digits opens without pressing a button. */
  length: number;
  after: LockAfter;
  /** Set when a finger or face opens it too: what `askFinger` needs. */
  finger?: string;
  /** Wrong tries in a row, and until when the next one waits. */
  failed?: number;
  until?: number;
}

/** Digits only, also when the keyboard writes Bangla ones. Pure. */
export function cleanPin(text: string): string {
  return text
    .replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - "০".charCodeAt(0)))
    .replace(/\D/g, "")
    .slice(0, PIN_MAX);
}

export async function makeLock(
  pin: string,
  keep: Pick<LockRecord, "after" | "finger"> = { after: "1" },
  iterations = ITERATIONS,
): Promise<LockRecord> {
  if (pin.length < PIN_MIN) throw new Error("pin-short");
  const salt = randomBytes(16);
  return {
    salt: toBase64Url(salt),
    iterations,
    check: await wrapKey(await generateKey(), await deriveKeyFromPassword(pin, salt, iterations)),
    length: pin.length,
    after: keep.after,
    ...(keep.finger ? { finger: keep.finger } : {}),
  };
}

export async function isPin(lock: LockRecord, pin: string): Promise<boolean> {
  const key = await deriveKeyFromPassword(pin, fromBase64Url(lock.salt), lock.iterations);
  return unwrapKey(lock.check, key).then(
    () => true,
    () => false,
  );
}

const FREE_TRIES = 5;

/** How long to wait after this many wrong tries in a row: 30 s from the fifth, doubling up to an hour. Pure. */
export function waitAfter(failed: number): number {
  if (failed < FREE_TRIES) return 0;
  return Math.min(60 * 60_000, 30_000 * 2 ** (failed - FREE_TRIES));
}
