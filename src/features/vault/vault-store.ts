"use client";

import {
  backupIndex,
  getMeta,
  logActivity,
  markDirty,
  META,
  setMeta,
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
  return Boolean(await getMeta<VaultKeys>(META.vaultKeys));
}

function setKey(next: CryptoKey | null) {
  key = next;
  names.clear();
  touch();
  emit();
}

/** The wrapped keys live only in the index backup: without them no vault file opens again, so they never wait. */
function saveKeys() {
  // When this fails (offline), the index stays marked as changed and is saved later.
  void backupIndex().catch(() => undefined);
}

export async function setupVault(password: string): Promise<string> {
  const vault = await createVaultKeys(password);
  await setMeta(META.vaultKeys, vault.keys);
  await markDirty();
  saveKeys();
  await logActivity({ kind: "vault", text: "vault" });
  setKey(vault.key);
  return vault.recoveryCode;
}

export async function unlockVault(input: { password: string } | { recovery: string }): Promise<void> {
  const keys = await getMeta<VaultKeys>(META.vaultKeys);
  if (!keys) throw new Error("no-vault");
  const unlocked =
    "password" in input
      ? await unlockWithPassword(keys, input.password)
      : await unlockWithRecovery(keys, input.recovery);
  setKey(unlocked);
}

export function lockVault(): void {
  clearTimeout(timer);
  if (key) setKey(null);
}

export async function changeVaultPassword(password: string): Promise<void> {
  const keys = await getMeta<VaultKeys>(META.vaultKeys);
  if (!keys || !key) throw new Error("vault-locked");
  await setMeta(META.vaultKeys, await rewrapPassword(keys, key, password));
  await markDirty();
  saveKeys();
}

export async function newRecoveryKey(): Promise<string> {
  const keys = await getMeta<VaultKeys>(META.vaultKeys);
  if (!keys || !key) throw new Error("vault-locked");
  const rotated = await rotateRecovery(keys, key);
  await setMeta(META.vaultKeys, rotated.keys);
  await markDirty();
  saveKeys();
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
