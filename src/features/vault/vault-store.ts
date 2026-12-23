"use client";

import {
  allVaultKeys,
  backupIndex,
  libraryDb,
  logActivity,
  lookForVault,
  markDirty,
  storeVaultKeys,
  type VaultKeys,
} from "@/features/library";
import { decryptJson, encryptJson } from "@/lib/crypto";
import {
  changePassword as rewrapPassword,
  createVaultKeys,
  rotateRecovery,
  unlockWithPassword,
  unlockWithRecovery,
} from "./vault-keys";

/**
 * The unlocked vault key lives only in this tab's memory and is dropped after
 * 10 idle minutes, on lock, or when the page closes.
 */

const AUTO_LOCK_MS = 10 * 60 * 1000;

type Listener = () => void;
const listeners = new Set<Listener>();
let key: CryptoKey | null = null;
/** Which vault is open, by its salt: nearly always the only one there is. */
let openSalt: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let version = 0;
const names = new Map<string, string>();

function emit() {
  version += 1;
  for (const fn of listeners) fn();
}

function touch() {
  clearTimeout(timer);
  if (key) timer = setTimeout(lockVault, AUTO_LOCK_MS);
}

export const vaultStore = {
  subscribe(fn: Listener) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Changes whenever the vault locks or unlocks. */
  version: () => version,
  serverVersion: () => 0,
};

export function vaultKey(): CryptoKey | null {
  if (key) touch();
  return key;
}

export function isVaultUnlocked(): boolean {
  return key !== null;
}

export async function vaultExists(): Promise<boolean> {
  return (await allVaultKeys()).length > 0;
}

/** More than one: made apart, on a device that hadn't heard of the first. Each has its own password. */
export async function severalVaults(): Promise<boolean> {
  return (await allVaultKeys()).length > 1;
}

const LOOK_MS = 3 * 60_000;

/** Is there a vault, on this device or any other? Throws when that can't be found out. */
export async function vaultAnywhere(): Promise<boolean> {
  if (await vaultExists()) return true;
  if (!navigator.onLine) throw new Error("offline");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), LOOK_MS);
  });
  try {
    await Promise.race([lookForVault(), late]);
  } finally {
    clearTimeout(timer);
  }
  return vaultExists();
}

function setKey(next: CryptoKey | null, salt: string | null = null) {
  key = next;
  openSalt = salt;
  names.clear();
  touch();
  emit();
}

/** Without the wrapped keys no vault file opens again, so they never wait: the index backup and the Vault topic get them now. */
function saveKeys() {
  // When this fails (offline), the index stays marked as changed and is saved later.
  void backupIndex().catch(() => undefined);
}

export async function setupVault(password: string): Promise<string> {
  const vault = await createVaultKeys(password);
  await storeVaultKeys([vault.keys, ...(await allVaultKeys())]);
  await markDirty();
  saveKeys();
  await logActivity({ kind: "vault", text: "vault" });
  setKey(vault.key, vault.keys.salt);
  return vault.recoveryCode;
}

export async function unlockVault(input: { password: string } | { recovery: string }): Promise<void> {
  let failure: unknown = new Error("no-vault");
  for (const keys of await allVaultKeys()) {
    try {
      const unlocked =
        "password" in input
          ? await unlockWithPassword(keys, input.password)
          : await unlockWithRecovery(keys, input.recovery);
      return setKey(unlocked, keys.salt);
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

export function lockVault(): void {
  clearTimeout(timer);
  if (!key) return;
  setKey(null);
  void forgetUploadedNames().catch(() => undefined);
}

/** The upload list has vault files' real names: rows that are done don't outlive an open vault. */
export async function forgetUploadedNames(): Promise<void> {
  const db = libraryDb();
  const vaults = await db.sources.where("kind").equals("vault").primaryKeys();
  await db.queue
    .where("[sourceId+state]")
    .anyOf(
      vaults.flatMap((id) => [
        [id, "done"],
        [id, "skipped"],
      ]),
    )
    // Moves are finished first (finishMoves).
    .filter((q) => !q.moveFrom?.length)
    .delete();
}

/** The open vault's wrapped keys. */
async function openKeys(): Promise<{ keys: VaultKeys; key: CryptoKey }> {
  const keys = (await allVaultKeys()).find((k) => k.salt === openSalt);
  if (!keys || !key) throw new Error("vault-locked");
  return { keys, key };
}

async function replaceKeys(next: VaultKeys): Promise<void> {
  await storeVaultKeys((await allVaultKeys()).map((k) => (k.salt === next.salt ? next : k)));
  await markDirty();
  saveKeys();
}

export async function changeVaultPassword(password: string): Promise<void> {
  const now = await openKeys();
  await replaceKeys(await rewrapPassword(now.keys, now.key, password));
}

export async function newRecoveryKey(): Promise<string> {
  const now = await openKeys();
  const rotated = await rotateRecovery(now.keys, now.key);
  await replaceKeys(rotated.keys);
  return rotated.recoveryCode;
}

export async function encryptName(name: string): Promise<string> {
  const k = vaultKey();
  if (!k) throw new Error("vault-locked");
  return `v1.${await encryptJson(name, k)}`;
}

/** The real name of a vault file (its stored name is encrypted). */
export async function decryptName(stored: string): Promise<string> {
  const cached = names.get(stored);
  if (cached) return cached;
  const k = vaultKey();
  if (!k || !stored.startsWith("v1.")) return stored;
  try {
    const name = await decryptJson<string>(stored.slice(3), k);
    names.set(stored, name);
    return name;
  } catch {
    return stored;
  }
}

/** Cipher handed to the upload engine while the vault is open. */
export function vaultCipher(): { key: CryptoKey; encryptName: (name: string) => Promise<string> } | null {
  const k = vaultKey();
  return k ? { key: k, encryptName } : null;
}
