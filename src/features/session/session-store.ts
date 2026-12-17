"use client";

import { publicEnv } from "@/config/env";
import { clearOwnerKey } from "@/features/invites";
import { closeLibraryDb, getMeta, libraryDb, META, openLibrary, setMeta } from "@/features/library";
import { clearOfflineCache } from "@/features/pwa";
import { SESSION_DATABASES, telegram, type TgUser } from "@/infrastructure/telegram";

/**
 * The app's sign-in and library state. One module-level store read with
 * useSyncExternalStore (useSession), so every screen agrees on it.
 */

export type OpenStep = "finding" | "creating" | "restoring";

export type SessionState =
  | { status: "booting" }
  | { status: "unsupported" }
  | { status: "not-configured" }
  | { status: "signed-out" }
  | { status: "invite"; user: TgUser }
  | { status: "opening"; user: TgUser; step: OpenStep | null }
  | { status: "ready"; user: TgUser; chatId: number; leader: boolean }
  | { status: "error"; user: TgUser | null; message: string };

type Listener = () => void;

const listeners = new Set<Listener>();
let state: SessionState = { status: "booting" };
let started = false;
let leader = false;

const INVITE_KEY = "shinduk.invite";

function set(next: SessionState) {
  state = next;
  for (const fn of listeners) fn();
}

export const sessionStore = {
  subscribe(fn: Listener) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  get: () => state,
  server: (): SessionState => ({ status: "booting" }),
};

export const relayConfigured = () => Boolean(publicEnv.NEXT_PUBLIC_RELAY_URL);

function supported(): boolean {
  return (
    typeof indexedDB !== "undefined" &&
    typeof WebSocket !== "undefined" &&
    typeof crypto?.subtle !== "undefined" &&
    typeof CompressionStream !== "undefined" &&
    typeof ReadableStream !== "undefined"
  );
}

/** One tab runs uploads; the others browse. The lock passes on when the leader closes. */
function claimLeadership(onLeader: () => void) {
  if (!("locks" in navigator)) {
    leader = true;
    onLeader();
    return;
  }
  void navigator.locks.request("shinduk-leader", () => {
    leader = true;
    onLeader();
    // Hold the lock for the life of the tab.
    return new Promise<never>(() => undefined);
  });
}

export function isLeader(): boolean {
  return leader;
}

/** Starts once per page: restores the Telegram session and opens the library. */
export function startSession(): void {
  if (started) return;
  started = true;
  if (!supported()) return set({ status: "unsupported" });
  if (!telegram().configured) return set({ status: "not-configured" });
  void boot();
}

async function boot() {
  try {
    const user = await telegram().currentUser();
    if (!user) return set({ status: "signed-out" });
    await afterSignIn(user);
  } catch (error) {
    set({ status: "error", user: null, message: errorMessage(error) });
  }
}

export async function afterSignIn(user: TgUser): Promise<void> {
  libraryDb(user.id);
  await setMeta(META.premium, user.premium);
  set({ status: "opening", user, step: null });
  try {
    if (relayConfigured() && !(await hasInvite())) {
      // A library made on another device carries the invite in its index backup.
      await openLibrary((step) => set({ status: "opening", user, step }), { create: false });
      if (!(await hasInvite())) return set({ status: "invite", user });
    }
    await finishOpening(user);
  } catch (error) {
    set({ status: "error", user, message: errorMessage(error) });
  }
}

async function hasInvite(): Promise<boolean> {
  const saved = await getMeta<string>(META.inviteCode);
  if (saved) return true;
  const local = localStorage.getItem(INVITE_KEY);
  if (local) {
    await setMeta(META.inviteCode, local);
    return true;
  }
  return false;
}

async function finishOpening(user: TgUser) {
  const info = await openLibrary((step) => set({ status: "opening", user, step }), { create: true });
  if (!info) throw new Error("library-missing");
  void refreshMembership(user);
  set({ status: "ready", user, chatId: info.chatId, leader });
  claimLeadership(() => {
    if (state.status === "ready") set({ ...state, leader: true });
  });
}

export type InviteError = "invalid" | "used" | "network";

/** Redeems a code. The owner sees in Settings which account joined with it (name, @username). */
function postRedeem(code: string, user: TgUser): Promise<Response> {
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ");
  return fetch(`${publicEnv.NEXT_PUBLIC_RELAY_URL ?? ""}/api/invites/redeem`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, tgId: user.id, name, username: user.username }),
  });
}

/**
 * Once per app start, tell the relay this member's current name. Redeeming a
 * code again with the same account uses no seat; it only updates the name.
 */
async function refreshMembership(user: TgUser): Promise<void> {
  if (!relayConfigured()) return;
  const code = await getMeta<string>(META.inviteCode).catch(() => undefined);
  if (code) await postRedeem(code, user).catch(() => undefined);
}

export async function redeemInvite(code: string): Promise<InviteError | null> {
  if (state.status !== "invite") return null;
  const user = state.user;
  const clean = code.trim().toUpperCase();
  try {
    const res = await postRedeem(clean, user);
    if (res.status === 404 || res.status === 400) return "invalid";
    if (res.status === 410) return "used";
    if (!res.ok) return "network";
  } catch {
    return "network";
  }
  localStorage.setItem(INVITE_KEY, clean);
  await setMeta(META.inviteCode, clean);
  set({ status: "opening", user, step: null });
  try {
    await finishOpening(user);
  } catch (error) {
    set({ status: "error", user, message: errorMessage(error) });
  }
  return null;
}

export async function retrySession(): Promise<void> {
  if (state.status === "error" && state.user) await afterSignIn(state.user);
  else {
    set({ status: "booting" });
    await boot();
  }
}

export async function signOut(options: { eraseLocal: boolean }): Promise<void> {
  await telegram().logOut();
  await closeLibraryDb({ delete: options.eraseLocal });
  for (const name of SESSION_DATABASES) {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  }
  await clearOfflineCache();
  clearOwnerKey();
  // A fresh page drops every in-memory copy (keys, thumbnails, the vault).
  window.location.reload();
}

export function currentUser(): TgUser | null {
  return "user" in state ? state.user : null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
