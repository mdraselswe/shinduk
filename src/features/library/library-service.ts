import { telegram, type TelegramGateway } from "@/infrastructure/telegram";
import { parseCaption } from "./caption";
import { effectiveDate } from "./dates";
import { applyChanges, changesAreEnough, type IndexBase } from "./file-changes";
import { libraryDb, logActivity, markDirty, META, getMeta, setMeta } from "./db";
import { forgetOnDisk } from "./disk-paths";
import { kindOf, mimeOf } from "./kinds";
import {
  ENDED_SHARES_MS,
  newerDrops,
  newerFileChanges,
  newerShares,
  newerSourceChanges,
  planAlbumMerge,
  withoutMarks,
} from "./merge";
import { deadLights, giveUpLights, withoutDeadLight } from "./light-copies";
import { lostIds, lostOnTelegram, setLostIds } from "./lost-files";
import { baseName, joinPath, parentPath, uniqueName } from "./paths";
import { readPeopleMarks, savePeopleMarks, sharesPeople } from "./people-marks";
import { allVaultKeys, readVaultKeys, saveVaultKeys, takeVaultKeys } from "./vault-copies";
import type {
  AlbumItem,
  AlbumsSnapshot,
  AlbumTombstone,
  FileEntry,
  IndexSnapshot,
  RemotePart,
  ShareEntry,
  Source,
} from "./types";

export const LIBRARY_TITLE = "Shinduk Library";
export const LIBRARY_MARKER = "shinduk-library:v1";
const LIBRARY_DESCRIPTION = `Your Shinduk backup. Please don't delete or rename this group or its topics. ${LIBRARY_MARKER}`;
export const SYSTEM_TOPIC = "⚙️ System";
export const VAULT_TOPIC = "🔐 Vault";
export const PHONE_TOPIC = "📱 Phone";
const INDEX_TAG = "#shinduk-index";
/** Other words than the whole backup's: Telegram's search must not mix them up. */
const CHANGES_TAG = "#shinduk-changes";
const KEEP_BACKUPS = 3;
/** The one before the newest stays, for a device that is just reading it. */
const KEEP_CHANGES = 2;
/** Other devices' backups merged while a new device opens; the rest come in the background. */
const RESTORE_MERGES = 4;

export interface LibraryInfo {
  chatId: number;
  systemTopicId: number;
  restored: "none" | "snapshot" | "captions";
}

const gw = (): TelegramGateway => telegram();

/** A topic of the group. Two can have the same title (two PCs that both back up "Pictures"). */
interface Topic {
  id: number;
  title: string;
}

async function ensureTopic(chatId: number, title: string, metaKey: string, existing: readonly Topic[]) {
  const saved = await getMeta<number>(metaKey);
  if (saved) return saved;
  const id = existing.findLast((t) => t.title === title)?.id ?? (await gw().createTopic(chatId, title));
  await setMeta(metaKey, id);
  return id;
}

/**
 * Finds or creates the library group and its system topics, and restores the
 * index on a fresh device. Safe to call on every start.
 */
export async function openLibrary(
  onStep?: (step: "finding" | "creating" | "restoring") => void,
  options: { create?: boolean } = {},
): Promise<LibraryInfo | null> {
  let chatId = await getMeta<number>(META.libraryChatId);
  let restored: LibraryInfo["restored"] = "none";
  const empty = (await libraryDb().files.count()) === 0 && (await libraryDb().sources.count()) === 0;

  if (!chatId) {
    onStep?.("finding");
    chatId = (await gw().findChatByDescriptionMarker(LIBRARY_TITLE, LIBRARY_MARKER)) ?? undefined;
    if (!chatId && options.create === false) return null;
    if (!chatId) {
      onStep?.("creating");
      chatId = await gw().createForumGroup(LIBRARY_TITLE, LIBRARY_DESCRIPTION);
      await logActivity({ kind: "signin", text: "library.created" });
    }
    await setMeta(META.libraryChatId, chatId);
  }

  const topics = await gw().listTopics(chatId);
  if (await forgetMissingTopics(new Set(topics.map((t) => t.id)))) await markDirty();
  const systemTopicId = await ensureTopic(chatId, SYSTEM_TOPIC, META.systemTopicId, topics);

  if (empty) {
    onStep?.("restoring");
    restored = await restoreIndex(chatId, systemTopicId, topics);
  }
  return { chatId, systemTopicId, restored };
}

export async function ensureNamedTopic(kind: "vault" | "phone"): Promise<number> {
  const chatId = await requireLibraryChat();
  const key = kind === "vault" ? META.vaultTopicId : META.phoneTopicId;
  const title = kind === "vault" ? VAULT_TOPIC : PHONE_TOPIC;
  const saved = await getMeta<number>(key);
  if (saved) return saved;
  return ensureTopic(chatId, title, key, await gw().listTopics(chatId));
}

/** Its icon tells a vault's topic in every language. */
const isVaultTopic = (topic: Topic) => topic.title.startsWith("🔐");

/** Every topic with vault files or keys: earlier versions could make more than one. */
export async function vaultTopics(chatId: number): Promise<number[]> {
  return (await gw().listTopics(chatId)).filter(isVaultTopic).map((t) => t.id);
}

export async function requireLibraryChat(): Promise<number> {
  const chatId = await getMeta<number>(META.libraryChatId);
  if (!chatId) throw new Error("Library not ready");
  return chatId;
}

/**
 * Forgets topics that are no longer in the group: someone deleted them in
 * Telegram, and everything sent there would fail for ever. New ones are made
 * when they are needed. Returns whether any was gone.
 */
async function forgetMissingTopics(there: ReadonlySet<number>): Promise<boolean> {
  // A forum always has its "General" topic: an empty answer says nothing.
  if (there.size === 0) return false;
  const db = libraryDb();
  let gone = false;
  for (const key of [META.systemTopicId, META.vaultTopicId, META.phoneTopicId]) {
    const saved = await getMeta<number>(key);
    if (!saved || there.has(saved)) continue;
    await db.meta.delete(key);
    gone = true;
    // The index backups went with the topic: the next one is whole again.
    if (key === META.systemTopicId) await db.meta.bulkDelete([META.indexBase, META.changesHistory]);
    // The vault's keys too: they are sent again with the next backup.
    if (key === META.vaultTopicId) await db.meta.delete(META.vaultKeysSent);
  }
  for (const source of await db.sources.toArray()) {
    if (!source.topicId || there.has(source.topicId)) continue;
    await db.sources.update(source.id, { topicId: null });
    gone = true;
  }
  return gone;
}

/** Sending to a topic failed: looks which are left, and makes a new System topic if that one is gone. */
export async function repairTopics(): Promise<boolean> {
  const chatId = await requireLibraryChat();
  const topics = await gw().listTopics(chatId);
  const gone = await forgetMissingTopics(new Set(topics.map((t) => t.id)));
  if (gone) await ensureTopic(chatId, SYSTEM_TOPIC, META.systemTopicId, topics);
  return gone;
}

/** Topic for a backup source; created the first time a source uploads. */
export async function ensureSourceTopic(source: Source): Promise<number> {
  if (source.topicId) return source.topicId;
  const chatId = await requireLibraryChat();
  const icon = source.kind === "device" ? "📱" : source.kind === "linked" ? "💬" : "💻";
  const topicId =
    source.kind === "vault"
      ? // One topic for the vault's files and its keys.
        await ensureNamedTopic("vault")
      : await gw().createTopic(chatId, `${icon} ${source.label}`.slice(0, 128));
  await libraryDb().sources.update(source.id, { topicId });
  return topicId;
}

// ── snapshot backup ──────────────────────────────────────────────────────────

async function gzip(text: string): Promise<Blob> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).blob();
}

async function gunzip(stream: ReadableStream<Uint8Array>): Promise<string> {
  const gunzipper = new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>;
  return new Response(stream.pipeThrough(gunzipper)).text();
}

/** Raised when the index backup gets a new part: what this device already has is then sent once. */
const INDEX_PARTS = 3;

async function sendNewPartsOnce(): Promise<void> {
  if (((await getMeta<number>(META.indexParts)) ?? 0) >= INDEX_PARTS) return;
  if ((await sharesToSend()).length) await markDirty();
  if ((await allVaultKeys()).length) {
    // Earlier versions kept vault files' fingerprints: they go from here, and with the old backups from Telegram.
    await libraryDb()
      .files.filter((f) => withoutMarks(f) !== f)
      .modify({ hash: null, quick: "" });
    await setMeta(META.indexAfresh, true);
    await markDirty();
  }
  await setMeta(META.indexParts, INDEX_PARTS);
}

/**
 * Links for the person's other devices. A link holds its key, and the index
 * is not encrypted: fine for files in the same Telegram group, not for vault
 * files. A link whose files are gone is held back too: it can't be told.
 */
async function sharesToSend(): Promise<ShareEntry[]> {
  const db = libraryDb();
  const recent = await db.shares
    .filter((s) => !s.vault && s.expiresAt > Date.now() - ENDED_SHARES_MS)
    .toArray();
  const out: ShareEntry[] = [];
  for (const share of recent) {
    const files = await db.files.bulkGet(share.fileIds);
    if (share.vault === false || files.every((f) => f && !f.vault)) out.push(share);
  }
  return out;
}

/** The index as it is now: whole, or with only the given files. */
export async function buildSnapshot(only?: { base: number; ids: readonly string[] }): Promise<IndexSnapshot> {
  const db = libraryDb();
  const inviteCode = await getMeta<string>(META.inviteCode);
  const deleted = (await getMeta<string[]>(META.deletedFiles)) ?? [];
  const deletedAlbums = (await getMeta<AlbumTombstone[]>(META.deletedAlbums)) ?? [];
  const albums: AlbumsSnapshot = {
    albums: await db.albums.toArray(),
    items: await db.albumItems.toArray(),
    ...(deletedAlbums.length ? { deleted: deletedAlbums } : {}),
  };
  const people = sharesPeople() ? await readPeopleMarks() : { people: [] };
  const shares = await sharesToSend();
  const drops = await db.drops.toArray();
  const found = only ? await db.files.bulkGet([...only.ids]) : await db.files.toArray();
  const [vault, ...otherVaults] = await allVaultKeys();
  return {
    format: "shinduk-index",
    version: 1,
    exportedAt: Date.now(),
    libraryChatId: await requireLibraryChat(),
    sources: await db.sources.toArray(),
    files: found.filter((f) => f !== undefined).map(withoutMarks),
    ...(only ? { changes: { base: only.base, gone: only.ids.filter((_, i) => !found[i]) } } : {}),
    vault: vault ?? null,
    ...(otherVaults.length ? { otherVaults } : {}),
    ...(inviteCode ? { inviteCode } : {}),
    deviceId: await deviceId(),
    ...(deleted.length ? { deleted } : {}),
    ...(albums.albums.length || deletedAlbums.length ? { albums } : {}),
    ...(people.people.length || people.merged?.length ? { people } : {}),
    ...(shares.length ? { shares } : {}),
    ...(drops.length ? { drops } : {}),
  };
}

/** This browser's id for its index backups; made once. */
export async function deviceId(): Promise<string> {
  const saved = await getMeta<string>(META.deviceId);
  if (saved) return saved;
  const id = crypto.randomUUID().slice(0, 8);
  await setMeta(META.deviceId, id);
  return id;
}

/** Files deleted for good are remembered (newest last), so a backup from another device never brings them back. */
export async function rememberDeleted(ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  const known = (await getMeta<string[]>(META.deletedFiles)) ?? [];
  const next = [...new Set([...known, ...ids])];
  await setMeta(META.deletedFiles, next.slice(-MAX_TOMBSTONES));
}

const MAX_TOMBSTONES = 20_000;

/**
 * Uploads the index to the System topic. Mostly that is only what changed
 * since the last whole backup, so one new photo doesn't send everything again;
 * now and then, after many changes, or when asked (`whole`), it is everything,
 * pinned. Older ones are removed.
 */
export function backupIndex(options: { whole?: boolean } = {}): Promise<void> {
  // One at a time: two at once would each remove what the other just sent.
  const next = backingUp.then(
    () => sendIndex(options),
    () => sendIndex(options),
  );
  backingUp = next;
  return next;
}

let backingUp: Promise<void> = Promise.resolve();

/** Changes wait this long for more to come, so a run of edits is one backup. */
export const INDEX_BACKUP_DELAY = 60_000;
/** While files upload the index changes all the time; it is still saved this often. */
export const INDEX_BACKUP_BUSY = 10 * 60_000;

/** Whether the index should be saved now. Pure. `since`: the first change not saved yet. */
export const indexBackupDue = (since: number | null | undefined, uploading: boolean, now: number): boolean =>
  Boolean(since) && now - (since ?? 0) >= (uploading ? INDEX_BACKUP_BUSY : INDEX_BACKUP_DELAY);

async function sendIndex(options: { whole?: boolean }): Promise<void> {
  const db = libraryDb();
  const chatId = await requireLibraryChat();
  const topicId = await getMeta<number>(META.systemTopicId);
  if (!topicId) return;
  const startedAt = Date.now();
  // Read before the files: what changes after this stays listed for the next backup.
  const changed = await db.changes.toArray();
  const base = await getMeta<IndexBase>(META.indexBase);
  const afresh = (await getMeta<boolean>(META.indexAfresh)) ?? false;
  if (!options.whole && !afresh && changesAreEnough(base, changed, await db.files.count())) {
    await sendChanges(
      chatId,
      topicId,
      base,
      changed.map((c) => c.id),
    );
  } else {
    await sendWhole(chatId, topicId, afresh ? 1 : KEEP_BACKUPS);
    if (afresh) await setMeta(META.indexAfresh, false);
    await db.transaction("rw", db.changes, async () => {
      const now = await db.changes.bulkGet(changed.map((c) => c.id));
      const sent = changed.filter((c, i) => now[i]?.mark === c.mark);
      await db.changes.bulkDelete(sent.map((c) => c.id));
    });
  }
  // Before the index counts as saved: when this fails, the next try sends them.
  await saveVaultKeys();
  const last = (await getMeta<number>(META.dirtyAt)) ?? 0;
  await setMeta(META.dirtySince, last > startedAt ? last : null);
}

const stampOf = (snapshot: IndexSnapshot) =>
  `${new Date(snapshot.exportedAt).toISOString().replace(/[:.]/g, "-")}-d${snapshot.deviceId ?? "x"}`;

async function sendChanges(chatId: number, topicId: number, base: IndexBase, ids: string[]): Promise<void> {
  const snapshot = await buildSnapshot({ base: base.messageId, ids });
  const blob = await gzip(JSON.stringify(snapshot));
  const doc = await gw().sendDocument({
    chatId,
    topicId,
    file: blob,
    fileName: `shinduk-changes-${stampOf(snapshot)}.json.gz`,
    fileSize: blob.size,
    mime: "application/gzip",
    caption: `⚙️ Shinduk latest changes · ${String(ids.length)} files\n${CHANGES_TAG}\nKeep this message: it belongs to the pinned backup.`,
  });
  const next = [doc.messageId, ...((await getMeta<number[]>(META.changesHistory)) ?? [])];
  await setMeta(META.changesHistory, next.slice(0, KEEP_CHANGES));
  await setMeta(META.lastBackupAt, snapshot.exportedAt);
  await removeMessages(chatId, next.slice(KEEP_CHANGES));
}

async function removeMessages(chatId: number, messageIds: number[]): Promise<void> {
  if (messageIds.length)
    await gw()
      .deleteMessages(chatId, messageIds)
      .catch(() => undefined);
}

async function sendWhole(chatId: number, topicId: number, keep: number): Promise<void> {
  const snapshot = await buildSnapshot();
  const blob = await gzip(JSON.stringify(snapshot));
  const doc = await gw().sendDocument({
    chatId,
    topicId,
    file: blob,
    fileName: `shinduk-index-${stampOf(snapshot)}.json.gz`,
    fileSize: blob.size,
    mime: "application/gzip",
    caption: `⚙️ Shinduk index backup · ${String(snapshot.files.length)} files\n${INDEX_TAG}\nKeep this message: Shinduk restores your folders from it.`,
  });
  await gw().pin(chatId, doc.messageId);

  const history = (await getMeta<number[]>("backupHistory")) ?? [];
  const next = [doc.messageId, ...history];
  // This one has all earlier changes in it.
  const stale = [...next.slice(keep), ...((await getMeta<number[]>(META.changesHistory)) ?? [])];
  await setMeta("backupHistory", next.slice(0, keep));
  await setMeta(META.changesHistory, []);
  await setMeta(META.indexBase, { messageId: doc.messageId, at: snapshot.exportedAt } satisfies IndexBase);
  await setMeta(META.lastBackupAt, snapshot.exportedAt);
  await setMeta(META.lastBackupMessageId, doc.messageId);
  await removeMessages(chatId, stale);
}

async function restoreIndex(
  chatId: number,
  systemTopicId: number,
  topics: readonly Topic[],
): Promise<LibraryInfo["restored"]> {
  const backups = await latestBackups(chatId, systemTopicId);
  for (const [i, backup] of backups.entries()) {
    const newest = await downloadBackup(chatId, backup).catch(() => null);
    if (!newest) continue;
    await importSnapshot(newest.snapshot);
    // A few more devices' latest backups add what this one lacks; any others follow in the background.
    const merged = [...newest.messageIds];
    for (const other of backups.slice(i + 1, i + 1 + RESTORE_MERGES)) {
      // One that doesn't come now is read again with the next look at the other devices.
      const more = await downloadBackup(chatId, other).catch(() => null);
      if (more) await mergeSnapshot(more.snapshot, { markChanged: false });
      merged.push(...(more?.messageIds ?? []));
    }
    await setMeta(META.mergedBackups, merged);
    await logActivity({ kind: "signin", text: "library.restored", count: await libraryDb().files.count() });
    return "snapshot";
  }
  const rebuilt = await rebuildFromCaptions(chatId, topics);
  return rebuilt > 0 ? "captions" : "none";
}

interface BackupRef {
  messageId: number;
  date: number;
  /** null for backups written before devices were told apart. */
  device: string | null;
  /** The message with what that device changed after this backup. */
  changes?: number;
}

/** Each device's newest changes in the System topic: device to message. */
async function latestChanges(chatId: number, systemTopicId: number): Promise<Map<string, number>> {
  const { items } = await gw().searchDocuments({
    chatId,
    topicId: systemTopicId,
    query: CHANGES_TAG,
    limit: 30,
  });
  const newest = new Map<string, number>();
  for (const doc of items) {
    const device = /^shinduk-changes-.+-d([a-z0-9]+)\.json\.gz$/.exec(doc.fileName ?? "")?.[1];
    if (device && doc.messageId > (newest.get(device) ?? 0)) newest.set(device, doc.messageId);
  }
  return newest;
}

/** The newest index backup of each device in the System topic (and every older, unnamed one), newest first. */
export async function latestBackups(chatId: number, systemTopicId: number): Promise<BackupRef[]> {
  const { items } = await gw().searchDocuments({
    chatId,
    topicId: systemTopicId,
    query: INDEX_TAG,
    limit: 30,
  });
  const newest = new Map<string, BackupRef>();
  for (const doc of items) {
    const match = /^shinduk-index-.+?(?:-d([a-z0-9]+))?\.json\.gz$/.exec(doc.fileName ?? "");
    if (!match) continue;
    const device = match[1] && match[1] !== "x" ? match[1] : null;
    // Older backups don't say which device wrote them: each counts on its own (merging is add-only).
    const key = device ?? `message:${String(doc.messageId)}`;
    const seen = newest.get(key);
    if (!seen || doc.date > seen.date) newest.set(key, { messageId: doc.messageId, date: doc.date, device });
  }
  const changes = await latestChanges(chatId, systemTopicId);
  return [...newest.values()]
    .map((backup) => {
      const later = backup.device ? changes.get(backup.device) : undefined;
      // Message numbers only go up: an older one was made before this whole backup and is in it.
      return later && later > backup.messageId ? { ...backup, changes: later } : backup;
    })
    .sort((a, b) => b.date - a.date);
}

/** A device's whole backup together with what it changed since, and the messages that came from. */
async function downloadBackup(
  chatId: number,
  backup: BackupRef,
): Promise<{ snapshot: IndexSnapshot; messageIds: number[] } | null> {
  const whole = await downloadSnapshot(chatId, backup.messageId);
  if (!whole) return null;
  const later = backup.changes ? await downloadSnapshot(chatId, backup.changes) : null;
  return later && backup.changes
    ? { snapshot: applyChanges(whole, later), messageIds: [backup.messageId, backup.changes] }
    : { snapshot: whole, messageIds: [backup.messageId] };
}

/** Null for one that can't be read; throws when it doesn't come down at all. */
async function downloadSnapshot(chatId: number, messageId: number): Promise<IndexSnapshot | null> {
  const packed = await new Response(gw().download({ chatId, messageId })).blob();
  try {
    const snapshot = JSON.parse(await gunzip(packed.stream())) as IndexSnapshot;
    return snapshot.format === "shinduk-index" && snapshot.version === 1 ? snapshot : null;
  } catch {
    return null;
  }
}

/**
 * Brings in what other devices backed up since the last look: their newest
 * index backups, merged add-only (mergeSnapshot). Run on start and now and
 * then; returns how many files were added. Throws, after merging the others,
 * when one didn't come down: whoever asks must not think it has everything.
 */
export async function syncFromOtherDevices(): Promise<number> {
  const chatId = await getMeta<number>(META.libraryChatId);
  const systemTopicId = await getMeta<number>(META.systemTopicId);
  if (!chatId || !systemTopicId) return 0;
  await sendNewPartsOnce();
  const me = await deviceId();
  const own = new Set((await getMeta<number[]>("backupHistory")) ?? []);
  const merged = new Set((await getMeta<number[]>(META.mergedBackups)) ?? []);
  let added = 0;
  // Put last, so the ones still there are never the ones forgotten.
  const seen = (messageId: number) => {
    merged.delete(messageId);
    merged.add(messageId);
  };
  let failed: Error | null = null;
  const take = async (backup: BackupRef) => {
    const known = merged.has(backup.messageId);
    const got = known ? null : await downloadBackup(chatId, backup);
    if (got && got.snapshot.deviceId !== me) added += await mergeSnapshot(got.snapshot);
    seen(backup.messageId);
    got?.messageIds.forEach(seen);
    if (!known || !backup.changes) return;
    // The whole backup is here already: only what that device changed since.
    const later = merged.has(backup.changes) ? null : await downloadSnapshot(chatId, backup.changes);
    if (later) added += await mergeSnapshot(later);
    if (later || merged.has(backup.changes)) seen(backup.changes);
  };
  for (const backup of await latestBackups(chatId, systemTopicId)) {
    if (backup.device === me || own.has(backup.messageId)) continue;
    await take(backup).catch((error: unknown) => {
      failed = error instanceof Error ? error : new Error(String(error));
    });
  }
  await setMeta(META.mergedBackups, [...merged].slice(-60));
  if (failed) throw failed;
  return added;
}

/**
 * Merges another device's backup without changing anything this device
 * already has: new files and sources are added, files that device deleted
 * for good are dropped (their Telegram copies are gone), an invite or vault
 * is taken only when this device has none. Where both have something, the
 * newer change wins: a file's place, a source's name, an album, a person's
 * name, the vault's password, a revoked link. Returns how many files were added.
 */
export async function mergeSnapshot(
  snapshot: IndexSnapshot,
  options: { markChanged?: boolean } = {},
): Promise<number> {
  const db = libraryDb();
  const gone = snapshot.deleted ?? [];
  const leaving = (await db.files.bulkGet([...gone])).filter((f) => f !== undefined);
  const tables = [
    db.files,
    db.sources,
    db.meta,
    db.thumbs,
    db.albums,
    db.albumItems,
    db.people,
    db.faces,
    db.shares,
    db.drops,
  ];
  const changed = await db.transaction("rw", tables, async () => {
    const deleted = new Set([...((await getMeta<string[]>(META.deletedFiles)) ?? []), ...gone]);
    const have = new Set(await db.files.toCollection().primaryKeys());
    const dead = await deadLights();
    const incoming = snapshot.files.map((f) => withoutDeadLight(f, dead));
    const fresh = incoming.filter((f) => !have.has(f.id) && !deleted.has(f.id)).map(withoutMarks);
    const drop = gone.filter((id) => have.has(id));
    const haveSources = new Set(await db.sources.toCollection().primaryKeys());
    // Another device's folders can't sync from here: listed, not watched.
    const newSources = snapshot.sources
      .filter((s) => !haveSources.has(s.id))
      .map((s) => ({ ...s, lastScanAt: null, autoSync: false }));
    if (fresh.length) await db.files.bulkPut(fresh);
    const updated = await takeNewerChanges(incoming, have, deleted);
    if (drop.length) {
      await db.files.bulkDelete(drop);
      await db.thumbs.bulkDelete(drop);
      await db.albumItems.where("fileId").anyOf(drop).delete();
    }
    if (newSources.length) await db.sources.bulkPut(newSources);
    let others = 0;
    for (const remote of snapshot.sources) {
      const local = await db.sources.get(remote.id);
      const patch = local && newerSourceChanges(local, remote);
      if (!patch) continue;
      await db.sources.update(remote.id, patch);
      others += 1;
    }
    const shares = newerShares(await db.shares.toArray(), snapshot.shares ?? [], Date.now());
    if (shares.length) await db.shares.bulkPut(shares);
    others += shares.length;
    const drops = newerDrops(await db.drops.toArray(), snapshot.drops ?? []);
    if (drops.length) await db.drops.bulkPut(drops);
    others += drops.length;
    const albums = await mergeAlbums(snapshot.albums, deleted);
    const people = await savePeopleMarks(snapshot.people);
    if (gone.length) await rememberDeleted(gone);
    if (await takeVaultKeys(vaultsOf(snapshot))) others += 1;
    if (snapshot.inviteCode && !(await getMeta<string>(META.inviteCode)))
      await setMeta(META.inviteCode, snapshot.inviteCode);
    const any = fresh.length + drop.length + newSources.length + albums + people + updated + others > 0;
    return { added: fresh.length, any };
  });
  // Deleted for good over there: this device's folders don't send them again.
  await forgetOnDisk(leaving);
  // Nor does a small copy stay in Telegram: that device may not know of this one's.
  await giveUpLights(leaving);
  await checkSharers(leaving).catch((error: unknown) => console.warn("Shared copies not checked:", error));
  // This device's next backup then carries the union, so every device ends up with the same list.
  if (changed.any && options.markChanged !== false) await markDirty();
  return changed.added;
}

const vaultsOf = (snapshot: IndexSnapshot) => [
  ...(snapshot.vault ? [snapshot.vault] : []),
  ...(snapshot.otherVaults ?? []),
];

/**
 * A file added here may use the Telegram copy of one that another device
 * deleted for good before it heard of this one. Such files are looked up at
 * once and, if their copy is gone, listed as missing, so it goes up again.
 */
async function checkSharers(leaving: readonly FileEntry[]): Promise<void> {
  const messages = new Set(
    leaving.flatMap((f) => f.parts.map((p) => `${String(p.chatId)}:${String(p.messageId)}`)),
  );
  const hashes = [...new Set(leaving.flatMap((f) => (f.hash ? [f.hash] : [])))];
  if (!hashes.length) return;
  const sharers = (await libraryDb().files.where("hash").anyOf(hashes).toArray()).filter((f) =>
    f.parts.some((p) => messages.has(`${String(p.chatId)}:${String(p.messageId)}`)),
  );
  if (!sharers.length) return;
  const gone = await lostOnTelegram(sharers);
  if (gone.size) await setLostIds(new Set([...(await lostIds()), ...gone]));
}

/**
 * Files both devices have: where the other device changed one more lately
 * (moved, renamed, trashed, restored, starred), take its folder, name, trash
 * and favourite. A name the other folder already uses here gets " (2)".
 * Returns how many changed.
 */
async function takeNewerChanges(
  incoming: readonly FileEntry[],
  have: ReadonlySet<string>,
  deleted: ReadonlySet<string>,
): Promise<number> {
  const db = libraryDb();
  const candidates = incoming.filter(
    (f) => (f.changedAt || f.light || f.textAt) && have.has(f.id) && !deleted.has(f.id),
  );
  if (!candidates.length) return 0;
  const locals = await db.files.bulkGet(candidates.map((f) => f.id));
  let changed = 0;
  for (const [i, remote] of candidates.entries()) {
    const local = locals[i];
    if (!local) continue;
    const patch = newerFileChanges(local, remote);
    if (!patch) continue;
    const { path } = patch;
    const trashed = "trashedAt" in patch ? patch.trashedAt : local.trashedAt;
    const clash =
      path !== undefined && path !== local.path && !trashed
        ? await db.files
            .where("[sourceId+path]")
            .equals([local.sourceId, path])
            .filter((f) => f.id !== local.id && !f.trashedAt)
            .first()
        : undefined;
    if (clash && path !== undefined) {
      const dir = parentPath(path);
      const taken = new Set<string>();
      await db.files
        .where("sourceId")
        .equals(local.sourceId)
        .each((f) => {
          if (f.id !== local.id && !f.trashedAt && parentPath(f.path) === dir) taken.add(baseName(f.path));
        });
      const name = uniqueName(baseName(path), taken);
      if (name !== baseName(path)) {
        const disk = patch.originPath ?? remote.path;
        patch.path = joinPath(dir, name);
        patch.name = name;
        // Only a PC folder's files keep a disk path.
        if (local.originPath !== undefined || remote.originPath !== undefined)
          patch.originPath = disk === patch.path ? undefined : disk;
      }
    }
    await db.files.update(local.id, patch);
    changed += 1;
  }
  return changed;
}

/** Albums by id, the newer change winning; deleted albums stay deleted. Returns how many changed. */
async function mergeAlbums(incoming: AlbumsSnapshot | undefined, deletedFiles: ReadonlySet<string>) {
  if (!incoming) return 0;
  const db = libraryDb();
  // A file deleted for good is in no album: left in, it would look like a change at every merge.
  const alive = (i: AlbumItem) => !deletedFiles.has(i.fileId);
  const plan = planAlbumMerge(
    {
      albums: await db.albums.toArray(),
      items: await db.albumItems.toArray(),
      tombstones: (await getMeta<AlbumTombstone[]>(META.deletedAlbums)) ?? [],
    },
    { ...incoming, items: incoming.items.filter(alive) },
  );
  for (const { album, items } of plan.put) {
    await db.albums.put(album);
    await db.albumItems.where("albumId").equals(album.id).delete();
    await db.albumItems.bulkPut(items);
  }
  if (plan.drop.length) {
    await db.albums.bulkDelete(plan.drop);
    await db.albumItems.where("albumId").anyOf(plan.drop).delete();
  }
  await setMeta(META.deletedAlbums, plan.tombstones);
  return plan.put.length + plan.drop.length;
}

export async function importSnapshot(snapshot: IndexSnapshot): Promise<void> {
  const gone = new Set(snapshot.deleted ?? []);
  const db = libraryDb();
  const tables = [
    db.files,
    db.sources,
    db.meta,
    db.albums,
    db.albumItems,
    db.people,
    db.faces,
    db.shares,
    db.drops,
  ];
  await db.transaction("rw", tables, async () => {
    await db.sources.bulkPut(snapshot.sources.map((s) => ({ ...s, lastScanAt: null })));
    await db.files.bulkPut(snapshot.files.filter((f) => !gone.has(f.id)).map(withoutMarks));
    // Another device's older backup, merged next, may still list them.
    await rememberDeleted([...gone]);
    if (snapshot.albums) {
      await db.albums.bulkPut(snapshot.albums.albums);
      await db.albumItems.bulkPut(snapshot.albums.items);
      if (snapshot.albums.deleted) await setMeta(META.deletedAlbums, snapshot.albums.deleted);
    }
    await savePeopleMarks(snapshot.people);
    await db.shares.bulkPut(newerShares(await db.shares.toArray(), snapshot.shares ?? [], Date.now()));
    await db.drops.bulkPut(newerDrops(await db.drops.toArray(), snapshot.drops ?? []));
    await takeVaultKeys(vaultsOf(snapshot));
    if (snapshot.inviteCode) await setMeta(META.inviteCode, snapshot.inviteCode);
  });
}

/**
 * Every piece is there and together they hold the whole file. An upload that
 * stopped half-way must never count as a backup: "Free up space" and the
 * duplicate check would trust it.
 */
function isWhole(file: FileEntry, pieces: number): boolean {
  // Array.from: `every` alone skips the holes left by missing pieces.
  const parts = Array.from<RemotePart | undefined>(file.parts);
  if (parts.length !== pieces || !parts.every((p) => p !== undefined)) return false;
  const sent = parts.reduce((n, p) => n + (p?.size ?? 0), 0);
  // A vault piece is a little bigger than what it holds.
  return file.vault ? sent > file.size : sent === file.size;
}

/** Last resort: reads every Shinduk caption in the library group and rebuilds the index. */
export async function rebuildFromCaptions(chatId: number, topics: readonly Topic[]): Promise<number> {
  const db = libraryDb();
  const byFile = new Map<string, FileEntry>();
  /** How many pieces each file was split into, as its captions say. */
  const pieceCount = new Map<string, number>();
  const sources = new Map<string, Source>();
  for (const topic of topics) {
    const { id: topicId, title } = topic;
    if (title === SYSTEM_TOPIC) continue;
    let offsetId = 0;
    for (;;) {
      const page = await gw().searchDocuments({ chatId, topicId, offsetId, limit: 100 });
      for (const doc of page.items) {
        const meta = parseCaption(doc.caption);
        if (!meta) continue;
        if (!sources.has(meta.src)) {
          sources.set(meta.src, {
            id: meta.src,
            kind: isVaultTopic(topic) ? "vault" : title === PHONE_TOPIC ? "device" : "folder",
            label: title.replace(/^\S+\s/, ""),
            topicId,
            createdAt: doc.date,
            lastScanAt: null,
            autoSync: false,
            excludes: [],
          });
        }
        const entry = byFile.get(meta.id) ?? {
          id: meta.id,
          sourceId: meta.src,
          path: meta.p,
          name: baseName(meta.p),
          size: meta.s,
          mime: mimeOf(meta.p, doc.mime),
          kind: kindOf(meta.p, doc.mime),
          modifiedAt: meta.m,
          takenAt: meta.t ?? null,
          date: effectiveDate({ takenAt: meta.t ?? null, modifiedAt: meta.m }),
          hash: meta.h ?? null,
          quick: "",
          parts: [],
          vault: meta.e === 1,
          uploadedAt: doc.date,
          trashedAt: null,
          favorite: false,
        };
        entry.parts[meta.pi ?? 0] = { chatId, messageId: doc.messageId, size: doc.size };
        byFile.set(meta.id, entry);
        pieceCount.set(meta.id, Math.max(meta.pc ?? 1, pieceCount.get(meta.id) ?? 1));
      }
      if (page.nextOffsetId === null) break;
      offsetId = page.nextOffsetId;
    }
  }
  // The captions say nothing about the vault's keys: without them its files could be listed but never opened.
  for (const topic of topics.filter(isVaultTopic))
    if (await takeVaultKeys(await readVaultKeys(chatId, topic.id))) await markDirty();
  const deleted = new Set((await getMeta<string[]>(META.deletedFiles)) ?? []);
  // Add-only: files and folders already here keep what this device knows (favourites, trash, fingerprints).
  const have = new Set(await db.files.toCollection().primaryKeys());
  const haveSources = new Set(await db.sources.toCollection().primaryKeys());
  const complete = [...byFile.values()].filter(
    (f) => isWhole(f, pieceCount.get(f.id) ?? 1) && !have.has(f.id) && !deleted.has(f.id),
  );
  await db.sources.bulkPut([...sources.values()].filter((s) => !haveSources.has(s.id)));
  await db.files.bulkPut(complete);
  if (complete.length) await logActivity({ kind: "signin", text: "library.rebuilt", count: complete.length });
  return complete.length;
}

/** Settings → "Rebuild from Telegram": re-reads every caption and merges what it finds. */
export async function rebuildLibrary(): Promise<number> {
  const chatId = await requireLibraryChat();
  return rebuildFromCaptions(chatId, await gw().listTopics(chatId));
}
