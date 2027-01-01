"use client";

import { publicEnv } from "@/config/env";
import {
  getMeta,
  libraryDb,
  markDirty,
  META,
  type DropEntry,
  type DropGuestEntry,
  type DropViewEntry,
} from "@/features/library";
import { telegram } from "@/infrastructure/telegram";
import { decryptJson, encryptJson, fromBase64Url } from "@/lib/crypto";
import { createRemoteDrop, dropApi, type DropApi, type RemoteFile, type RemoteFolder } from "./drop-api";
import {
  dropKey,
  guestUrl,
  newId,
  newKey,
  newSecret,
  openMeta,
  OWNER_GUEST,
  viewUrl,
  type DropMeta,
  type ViewBundle,
  type Welcome,
} from "./drop-link";

/**
 * The owner's side of shared folders (docs/adr/0014): each lives in its own
 * private Telegram group, with the Shinduk bot in it. Its keys and guest links
 * are kept in the library index (`drops`), like share links.
 */

export const DAY = 86_400_000;
export const GUEST_DAYS = [7, 30, 90] as const;
export const GUEST_QUOTAS_GB = [1, 5, 20] as const;
const GB = 1024 ** 3;

export const isClosed = (d: DropEntry) => (d.closedAt ?? 0) > (d.reopenedAt ?? 0);

/** Open folders first, then closed ones; the newest first in each. */
export async function listDrops(): Promise<DropEntry[]> {
  return (await libraryDb().drops.toArray()).sort(
    (a, b) => Number(isClosed(a)) - Number(isClosed(b)) || b.createdAt - a.createdAt,
  );
}

export const ownerApi = (drop: DropEntry): DropApi => dropApi(drop.id, { owner: drop.ownerSecret });

/** Makes the group, puts the bot in it and registers the folder with the relay. */
export async function createDrop(name: string): Promise<DropEntry> {
  const bot = publicEnv.NEXT_PUBLIC_SHARE_BOT;
  if (!bot) throw new Error("no-relay");
  const tg = telegram();
  const user = await tg.currentUser();
  if (!user) throw new Error("signed-out");
  const invite = (await getMeta<string>(META.inviteCode)) ?? "";
  const clean = name.trim().slice(0, 100);
  const chatId = await tg.createGuestGroup(
    `Shinduk · ${clean}`,
    "Guest uploads for Shinduk. Leave the bot in.",
    bot,
  );
  const drop: DropEntry = {
    id: newId(),
    name: clean,
    chatId,
    ownerSecret: newSecret(),
    ownerKey: newKey(),
    createdAt: Date.now(),
    guests: [],
  };
  const key = await dropKey(drop.ownerKey);
  await createRemoteDrop(
    {
      id: drop.id,
      chatId,
      ownerTgId: user.id,
      ownerSecret: drop.ownerSecret,
      name: await encryptJson(clean, key),
    },
    invite,
  ).catch(async (error: unknown) => {
    // The relay does not know the folder: its group, made a moment ago and empty, goes again.
    await tg.deleteGroup(chatId).catch(() => undefined);
    throw error;
  });
  await libraryDb().drops.put(drop);
  await markDirty();
  return drop;
}

export interface NewGuest {
  label: string;
  days: number;
  quotaGb: number;
  password: string;
}

/** A link for one person. Returns the link to give them. */
export async function addGuest(drop: DropEntry, input: NewGuest, origin: string): Promise<string> {
  const user = await telegram().currentUser();
  const guest: DropGuestEntry = {
    id: newId(),
    label: input.label.trim().slice(0, 80),
    token: newSecret(),
    key: newKey(),
    expiresAt: Date.now() + input.days * DAY,
    quota: input.quotaGb * GB,
    hasPassword: Boolean(input.password),
    createdAt: Date.now(),
  };
  const welcome: Welcome = { folder: drop.name, owner: user?.firstName ?? "" };
  await ownerApi(drop).addGuest({
    id: guest.id,
    token: guest.token,
    label: await encryptJson(guest.label, await dropKey(drop.ownerKey)),
    welcome: await encryptJson(welcome, await dropKey(guest.key)),
    expiresAt: guest.expiresAt,
    quota: guest.quota,
    ...(input.password ? { password: input.password } : {}),
  });
  const guests = [...drop.guests, guest];
  await libraryDb().drops.update(drop.id, { guests });
  await markDirty();
  await shareNewKey({ ...drop, guests });
  return linkOf(drop, guest, origin);
}

const everyone = (drop: DropEntry) => drop.guests.map((g) => g.id).concat(OWNER_GUEST);

/** Public links for every file that do not open every person's files yet. */
export const viewsBehind = (drop: DropEntry, now: number) =>
  (drop.views ?? []).filter(
    (v) =>
      !v.folders &&
      !v.revokedAt &&
      v.expiresAt > now &&
      everyone(drop).some((id) => !(v.senders ?? []).includes(id)),
  );

/**
 * A public link made for every file must open a new person's files too. One that
 * could not be told (no connection) is told when the folder is next opened.
 */
export async function shareNewKey(drop: DropEntry): Promise<void> {
  const told = new Set<string>();
  for (const view of viewsBehind(drop, Date.now()))
    await sealBundle(drop, view.key, everyone(drop))
      .then((bundle) => ownerApi(drop).changeView(view.id, { bundle }))
      .then(() => told.add(view.id))
      .catch((error: unknown) => console.warn("Public link:", error));
  if (told.size === 0) return;
  await libraryDb().drops.update(drop.id, {
    views: (drop.views ?? []).map((v) => (told.has(v.id) ? { ...v, senders: everyone(drop) } : v)),
  });
}

/** The folder's and owner's names and the keys of these senders, encrypted with the link's key. */
async function sealBundle(drop: DropEntry, viewKey: string, senders: readonly string[]): Promise<string> {
  const user = await telegram().currentUser();
  const keys: Record<string, string> = {};
  for (const id of senders) {
    const key = id === OWNER_GUEST ? drop.ownerKey : drop.guests.find((g) => g.id === id)?.key;
    if (key) keys[id] = key;
  }
  const bundle: ViewBundle = { folder: drop.name, owner: user?.firstName ?? "", keys };
  return encryptJson(bundle, await dropKey(viewKey));
}

export interface NewView {
  days: number;
  password: string;
  /** Only these folders ("" for files outside any folder), with the files in them now; absent: everything. */
  chosen?: { folders: string[]; files: { id: string; guestId: string }[] };
  /** Guests can find their photos with a selfie. */
  faces?: boolean;
}

export async function addView(drop: DropEntry, input: NewView, origin: string): Promise<string> {
  const senders = input.chosen ? [...new Set(input.chosen.files.map((f) => f.guestId))] : everyone(drop);
  const view: DropViewEntry = {
    id: newId(),
    token: newSecret(),
    key: newKey(),
    ...(input.chosen ? { folders: input.chosen.folders } : {}),
    senders,
    ...(input.faces ? { faces: true } : {}),
    expiresAt: Date.now() + input.days * DAY,
    hasPassword: Boolean(input.password),
    createdAt: Date.now(),
  };
  await ownerApi(drop).addView({
    id: view.id,
    token: view.token,
    bundle: await sealBundle(drop, view.key, senders),
    ...(input.chosen ? { files: input.chosen.files.map((f) => f.id) } : {}),
    expiresAt: view.expiresAt,
    ...(input.password ? { password: input.password } : {}),
  });
  await libraryDb().drops.update(drop.id, { views: [...(drop.views ?? []), view] });
  await markDirty();
  return viewLinkOf(drop, view, origin);
}

export function viewLinkOf(drop: DropEntry, view: DropViewEntry, origin: string): string {
  return viewUrl(origin, {
    dropId: drop.id,
    viewId: view.id,
    token: view.token,
    key: fromBase64Url(view.key),
  });
}

export async function revokeView(drop: DropEntry, viewId: string): Promise<void> {
  await ownerApi(drop).changeView(viewId, { revoke: true });
  const now = Date.now();
  await libraryDb().drops.update(drop.id, {
    views: (drop.views ?? []).map((v) => (v.id === viewId ? { ...v, revokedAt: now } : v)),
  });
  await markDirty();
}

export function linkOf(drop: DropEntry, guest: DropGuestEntry, origin: string): string {
  return guestUrl(origin, {
    dropId: drop.id,
    guestId: guest.id,
    token: guest.token,
    key: fromBase64Url(guest.key),
  });
}

export async function revokeGuest(drop: DropEntry, guestId: string): Promise<void> {
  await ownerApi(drop).changeGuest(guestId, { revoke: true });
  const now = Date.now();
  await libraryDb().drops.update(drop.id, {
    guests: drop.guests.map((g) => (g.id === guestId ? { ...g, revokedAt: now } : g)),
  });
  await markDirty();
}

/** More time or more space for one person's link; the link itself stays as it is. */
export async function extendGuest(
  drop: DropEntry,
  guestId: string,
  change: { expiresAt: number; quota: number },
): Promise<void> {
  await ownerApi(drop).changeGuest(guestId, change);
  await libraryDb().drops.update(drop.id, {
    guests: drop.guests.map((g) => (g.id === guestId ? { ...g, ...change } : g)),
  });
  await markDirty();
}

/** A closed folder's links work again, those that have not ended or been stopped. */
export async function reopenDrop(drop: DropEntry): Promise<void> {
  await ownerApi(drop).reopen();
  await libraryDb().drops.update(drop.id, { reopenedAt: Date.now() });
  await markDirty();
}

/** Ends the folder: guests can't open it any more. The owner still sees and downloads its files, and can open it again. */
export async function closeDrop(drop: DropEntry): Promise<void> {
  await ownerApi(drop)
    .close()
    .catch((error: unknown) => {
      if (!(error instanceof Error && error.message === "not_found")) throw error;
    });
  await libraryDb().drops.update(drop.id, { closedAt: Date.now() });
  await markDirty();
}

/** A file as the screens show it. */
export interface DropItem {
  remote: RemoteFile;
  meta: DropMeta;
  key: CryptoKey;
  /** Who sent it: a guest's name, or null for the owner. */
  from: string | null;
}

export interface DropFolderItem {
  remote: RemoteFolder;
  path: string;
}

/** Every file and folder in it, readable: the owner holds every guest's key. */
export async function ownerFiles(drop: DropEntry): Promise<{ items: DropItem[]; folders: DropFolderItem[] }> {
  const { files, folders } = await ownerApi(drop).files();
  const keys = new Map<string, { key: CryptoKey; from: string | null }>();
  keys.set(OWNER_GUEST, { key: await dropKey(drop.ownerKey), from: null });
  for (const g of drop.guests) keys.set(g.id, { key: await dropKey(g.key), from: g.label });
  const items: DropItem[] = [];
  for (const remote of files) {
    const who = keys.get(remote.guestId);
    if (!who) continue;
    const meta = await openMeta(remote.meta, who.key).catch(() => null);
    if (meta) items.push({ remote, meta, key: who.key, from: who.from });
  }
  const out: DropFolderItem[] = [];
  for (const remote of folders) {
    const who = keys.get(remote.guestId);
    const path = who ? await decryptJson<string>(remote.path, who.key).catch(() => null) : null;
    if (path) out.push({ remote, path });
  }
  return { items, folders: out };
}
