import {
  diskPathOf,
  kindOf,
  libraryDb,
  logActivity,
  lostIds,
  markDirty,
  type QueueItem,
  type Source,
  sameOnDisk,
  vaultedKey,
} from "@/features/library";
import type { Collection, InsertType } from "dexie";
import { compileExcludes, DEFAULT_EXCLUDES } from "./exclude";
import { quickFingerprint } from "./hashing";
import { dropInbox, forgetFolder, inboxOf, reviveFolder } from "@/infrastructure/native";
import { mapLimit, yieldToMain } from "@/lib/concurrency";
import { hashOffThread } from "./media-worker-client";
import { heldFile, holdFile, KEEP_COPY_LIMIT } from "./picked";
import { dropPieces } from "./pieces";
import { finishTakeout, startTakeout, takeoutWaiting } from "./takeout";
import type { TakeoutFile } from "./takeout-plan";

/**
 * Backup sources: PC folders (File System Access handles, remembered in
 * IndexedDB) and one-off picks (phones, browsers without folder access).
 */

type PermissionedHandle = FileSystemDirectoryHandle & {
  queryPermission?: (d: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (d: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
  values?: () => AsyncIterable<FileSystemHandle>;
};

type DirectoryPicker = (options?: {
  id?: string;
  mode?: "read" | "readwrite";
  startIn?: string;
}) => Promise<FileSystemDirectoryHandle>;

export function canPickFolders(): boolean {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

/** Photos and videos only, judged by extension (what a folder scan can see without reading). */
export function isMediaFile(name: string): boolean {
  const kind = kindOf(name);
  return kind === "photo" || kind === "video";
}

export async function pickFolder(
  startIn: "pictures" | "videos" | "desktop" | "documents" | "downloads" = "pictures",
): Promise<FileSystemDirectoryHandle | null> {
  const picker = (window as unknown as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker;
  if (!picker) return null;
  try {
    return await picker({ id: `shinduk-${startIn}`, mode: "read", startIn });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
}

/** Stands for the files right inside a folder, in Source.skipFolders. */
export const LOOSE_FILES = ".";

/** Not joinPath and parentPath: those take a "." out of a path. */
const inFolder = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** Where `inner` is inside `outer`: "" when they are the same folder, null when it isn't in it. */
async function pathInside(
  outer: FileSystemDirectoryHandle,
  inner: FileSystemDirectoryHandle,
): Promise<string | null> {
  const folder = reviveFolder(outer) as Partial<FileSystemDirectoryHandle>;
  const steps = await folder.resolve?.(reviveFolder(inner)).catch(() => null);
  return steps?.join("/") ?? null;
}

/** Folders inside this one that are kept in sync on their own: taking them here too would list every file twice. */
async function coveredFolders(
  dir: FileSystemDirectoryHandle,
  own: Pick<Source, "id" | "mediaOnly"> | null,
): Promise<string[]> {
  const db = libraryDb();
  const covered: string[] = [];
  for (const { sourceId, handle } of await db.handles.toArray()) {
    if (sourceId === own?.id) continue;
    const path = await pathInside(dir, liveFolders.get(sourceId) ?? handle);
    if (!path) continue;
    const source = await db.sources.get(sourceId);
    if (source?.autoSync && !source.removedAt && (!source.mediaOnly || own?.mediaOnly)) covered.push(path);
  }
  return covered;
}

export interface FolderContents {
  name: string;
  /** The folders right inside it, without those that are never backed up (node_modules…). */
  folders: string[];
  /** Which of them are backed up on their own already. */
  covered: string[];
  /** Are there files in no folder? */
  loose: boolean;
}

/** What is right inside a folder, for choosing what of it to back up. */
export async function folderContents(dir: FileSystemDirectoryHandle): Promise<FolderContents> {
  const excluded = compileExcludes(DEFAULT_EXCLUDES);
  const folders: string[] = [];
  let loose = false;
  for await (const entry of (dir as PermissionedHandle).values?.() ?? []) {
    if (excluded(entry.name)) continue;
    if (entry.kind === "directory") folders.push(entry.name);
    else loose = true;
  }
  const covered = new Set(await coveredFolders(dir, null));
  return {
    name: dir.name,
    folders: folders.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    covered: folders.filter((name) => covered.has(name)),
    loose,
  };
}

/** The same for a folder that is backed up already; null without access to it. */
export async function sourceContents(sourceId: string): Promise<FolderContents | null> {
  const dir = await folderHandle(sourceId);
  return dir ? folderContents(dir) : null;
}

/** The folder source with exactly this folder. */
async function sourceOf(handle: FileSystemDirectoryHandle): Promise<Source | null> {
  const db = libraryDb();
  for (const existing of await db.handles.toArray()) {
    const same = await reviveFolder(existing.handle)
      .isSameEntry(handle)
      .catch(() => false);
    const source = same ? await db.sources.get(existing.sourceId) : undefined;
    if (source) return source;
  }
  return null;
}

/** What was left out the last time, of what is right inside this folder. */
export async function skippedBefore(handle: FileSystemDirectoryHandle): Promise<string[]> {
  return skippedIn((await sourceOf(handle)) ?? {});
}

/** The same for a source; names, without what is left out deeper inside. */
export const skippedIn = (source: Pick<Source, "skipFolders">): string[] =>
  (source.skipFolders ?? []).filter((path) => folderOf(path) === "");

/**
 * Leaves these out from now on: names of what is right inside the source, or
 * inside its folder `within`. What is in Shinduk already stays there.
 */
export async function chooseFolders(sourceId: string, names: readonly string[], within = ""): Promise<void> {
  const db = libraryDb();
  const before = (await db.sources.get(sourceId))?.skipFolders ?? [];
  const skipFolders = [
    ...before.filter((path) => folderOf(path) !== within),
    ...names.map((name) => inFolder(within, name)),
  ];
  if (!before.length && !skipFolders.length) return;
  await db.sources.update(sourceId, { skipFolders });
  await markDirty();
}

/**
 * Backs up a folder the person chose, without what they left out. It becomes
 * part of a source that has it already instead of a second one: then
 * `within` is true.
 */
export async function takeFolder(
  handle: FileSystemDirectoryHandle,
  skip: readonly string[] = [],
): Promise<{ source: Source; within: boolean }> {
  const source = await addFolderSource(handle, { autoSync: true });
  const stored = (await libraryDb().handles.get(source.id))?.handle;
  const within = (stored && (await pathInside(stored, handle))) ?? "";
  await chooseFolders(source.id, skip, within);
  if (within) await letGoOfPick(handle);
  return { source, within: within !== "" };
}

/** A folder that was picked and then not taken: Android would keep its access for good. */
export async function letGoOfPick(handle: FileSystemDirectoryHandle): Promise<void> {
  if (!(await sourceOf(handle))) await forgetFolder(handle).catch(() => undefined);
}

/** The folder this one is in, when that is backed up and takes this one with it. */
async function takenWith(
  handle: FileSystemDirectoryHandle,
  options: { autoSync: boolean; mediaOnly?: boolean },
): Promise<Source | null> {
  const db = libraryDb();
  for (const { sourceId, handle: outer } of await db.handles.toArray()) {
    const path = await pathInside(liveFolders.get(sourceId) ?? outer, handle);
    if (!path) continue;
    const source = await db.sources.get(sourceId);
    if (!source || source.removedAt || (options.autoSync && !source.autoSync)) continue;
    if ((source.mediaOnly && !options.mediaOnly) || compileExcludes(source.excludes)(path)) continue;
    const skip = source.skipFolders ?? [];
    if (skip.some((left) => path.startsWith(`${left}/`))) continue;
    if (!skip.includes(path)) return source;
    // Left out before and chosen now: it is wanted after all.
    const skipFolders = skip.filter((left) => left !== path);
    await db.sources.update(source.id, { skipFolders });
    await markDirty();
    return { ...source, skipFolders };
  }
  return null;
}

export async function addFolderSource(
  handle: FileSystemDirectoryHandle,
  options: { autoSync: boolean; mediaOnly?: boolean; label?: string },
): Promise<Source> {
  const db = libraryDb();
  const known = await sourceOf(handle);
  if (known) {
    // Picked again: this object has access now, and the stored one may not.
    liveFolders.set(known.id, handle);
    await db.handles.put({ sourceId: known.id, handle });
    await requeueBlocked(known.id);
    // Adding it again from the "all photos" button narrows it to media; never the other way.
    if (options.mediaOnly && !known.mediaOnly) {
      await db.sources.update(known.id, { mediaOnly: true });
      return { ...known, mediaOnly: true };
    }
    return known;
  }
  const taken = await takenWith(handle, options);
  if (taken) return taken;
  const source: Source = {
    id: crypto.randomUUID().slice(0, 12),
    kind: "folder",
    label: options.label ?? handle.name,
    topicId: null,
    createdAt: Date.now(),
    lastScanAt: null,
    autoSync: options.autoSync,
    excludes: [...DEFAULT_EXCLUDES],
    ...(options.mediaOnly ? { mediaOnly: true } : {}),
  };
  await db.transaction("rw", [db.sources, db.handles], async () => {
    await db.sources.add(source);
    await db.handles.put({ sourceId: source.id, handle });
  });
  liveFolders.set(source.id, handle);
  return source;
}

export async function ensureDeviceSource(kind: "device" | "vault", label: string): Promise<Source> {
  const db = libraryDb();
  const existing = await db.sources.where("kind").equals(kind).first();
  if (existing) return existing;
  const source: Source = {
    id: kind === "vault" ? "vault" : crypto.randomUUID().slice(0, 12),
    kind,
    label,
    topicId: null,
    createdAt: Date.now(),
    lastScanAt: null,
    autoSync: false,
    excludes: [],
  };
  await db.sources.add(source);
  return source;
}

export type PermissionStatus = "granted" | "prompt" | "denied" | "missing";

/**
 * Folders picked or allowed in this session, as the very objects the browser gave.
 * Android's Chrome ties access to that object: the copy read back from IndexedDB
 * may have none, so files are opened through these while the app stays open.
 */
const liveFolders = new Map<string, FileSystemDirectoryHandle>();
/**
 * Files this session's scans put in the queue or found waiting there, by source
 * and path, for the same reason. Only those: a handle for every file of a big
 * folder would be held in memory for nothing.
 */
const liveFiles = new Map<string, FileSystemFileHandle>();
const fileKey = (sourceId: string, path: string) => `${sourceId}\u0000${path}`;

/** The folder's handle: the one from this session if there is one, else the stored one. */
export async function folderHandle(sourceId: string): Promise<FileSystemDirectoryHandle | null> {
  const live = liveFolders.get(sourceId);
  if (live) return live;
  const stored = (await libraryDb().handles.get(sourceId))?.handle;
  return stored ? reviveFolder(stored) : null;
}

export async function folderPermission(sourceId: string, ask = false): Promise<PermissionStatus> {
  const found = await folderHandle(sourceId);
  if (!found) return "missing";
  const handle = found as PermissionedHandle;
  if (!handle.queryPermission) return "granted";
  const state = await handle.queryPermission({ mode: "read" });
  if (state === "granted" || !ask || !handle.requestPermission) return state;
  const asked = await handle.requestPermission({ mode: "read" });
  if (asked === "granted") liveFolders.set(sourceId, found);
  return asked;
}

/**
 * Android's Chrome forgets folder access when the app closes, and its
 * requestPermission answers "denied" without asking. Choosing the folder
 * again in the picker gives access back: the new handle replaces the old one.
 */
export async function reconnectFolder(sourceId: string): Promise<"granted" | "cancelled" | "different"> {
  const db = libraryDb();
  const [row, source] = await Promise.all([db.handles.get(sourceId), db.sources.get(sourceId)]);
  if (!source) return "cancelled";
  const handle = await pickFolder();
  if (!handle) return "cancelled";
  const same = row
    ? await reviveFolder(row.handle)
        .isSameEntry(handle)
        .catch(() => false)
    : false;
  // Android can hand back a different object for the same folder: its name is the next best check.
  if (!same && handle.name !== (row?.handle.name ?? source.label)) return "different";
  await db.handles.put({ sourceId, handle });
  liveFolders.set(sourceId, handle);
  for (const key of [...liveFiles.keys()]) if (key.startsWith(fileKey(sourceId, ""))) liveFiles.delete(key);
  await requeueBlocked(sourceId);
  return "granted";
}

/** Files of a folder that failed while access was missing go back in the queue. */
export async function requeueBlocked(sourceId: string): Promise<number> {
  return libraryDb()
    .queue.where("sourceId")
    .equals(sourceId)
    .filter(
      (q) =>
        (q.state === "failed" && (q.error === "permission" || q.error === "file-missing")) ||
        (q.state === "queued" && q.error === "permission"),
    )
    .modify({ state: "queued", attempts: 0, error: null });
}

async function resolveFile(dir: FileSystemDirectoryHandle, path: string): Promise<File | null> {
  const segments = path.split("/").filter(Boolean);
  const name = segments.pop();
  if (!name) return null;
  let current = dir;
  try {
    for (const segment of segments) current = await current.getDirectoryHandle(segment);
    return await (await current.getFileHandle(name)).getFile();
  } catch (error) {
    // The browser refused (no access now), as opposed to the file being gone.
    if (error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError"))
      throw new Error("permission");
    return null;
  }
}

/** Opens a file of a folder source again (uploads resume after a reload). Throws "permission" without access. */
export async function fileFromSource(sourceId: string, path: string): Promise<File | null> {
  const seen = liveFiles.get(fileKey(sourceId, path));
  if (seen) {
    const file = await seen.getFile().catch(() => null);
    if (file) return file;
  }
  const dir = await folderHandle(sourceId);
  if (!dir) return null;
  return resolveFile(dir, path);
}

export interface ScanProgress {
  seen: number;
  queued: number;
  bytes: number;
  current: string;
}

export interface ScanResult extends ScanProgress {
  excluded: number;
  unchanged: number;
  /** Files still being written (copied in, downloaded): left for the next look. */
  settling: number;
}

/** A file changed less than this long ago may still be growing. */
export const SETTLE_MS = 5000;
/** A file that failed for good gets another chance on a look this much later. */
const FAILED_AGAIN_MS = 60 * 60_000;

async function* walk(
  dir: FileSystemDirectoryHandle,
  prefix: string,
  excluded: (path: string, isDir: boolean) => boolean,
  onExcluded: () => void,
  onUnreadable: () => void,
): AsyncGenerator<{ path: string; handle: FileSystemFileHandle }> {
  const entries = (dir as PermissionedHandle).values?.();
  if (!entries) return;
  for await (const entry of entries) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    const isDir = entry.kind === "directory";
    if (excluded(path, isDir)) {
      onExcluded();
      continue;
    }
    if (isDir) {
      // A folder the system keeps closed leaves only itself out, not everything after it.
      try {
        yield* walk(entry as FileSystemDirectoryHandle, path, excluded, onExcluded, onUnreadable);
      } catch (error) {
        console.warn("Folder could not be read:", path, error);
        onUnreadable();
      }
    } else yield { path, handle: entry as FileSystemFileHandle };
  }
}

/**
 * Walks a folder source and queues every new or changed file. "Changed" is
 * judged by size + modified time against the index, so a rescan of an
 * unchanged folder reads no file contents at all.
 */
export function scanFolderSource(
  sourceId: string,
  options: { onProgress?: (p: ScanProgress) => void; signal?: AbortSignal } = {},
): Promise<ScanResult> {
  return oneScanAtATime(sourceId, () => scan(sourceId, options));
}

const scans = new Map<string, Promise<unknown>>();

/**
 * Two looks at one folder at the same time (the screen's and the background's)
 * would both find the same new file and queue it twice: the second waits for
 * the first, also when that one runs in another tab.
 */
function oneScanAtATime<T>(sourceId: string, run: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && "locks" in navigator)
    return navigator.locks.request(`shinduk-scan-${sourceId}`, run) as Promise<T>;
  const next = (scans.get(sourceId) ?? Promise.resolve()).then(run, run);
  scans.set(sourceId, next);
  return next;
}

async function scan(
  sourceId: string,
  options: { onProgress?: (p: ScanProgress) => void; signal?: AbortSignal },
): Promise<ScanResult> {
  const db = libraryDb();
  const source = await db.sources.get(sourceId);
  const dir = await folderHandle(sourceId);
  if (!source || !dir) throw new Error("source-missing");
  const excludes = compileExcludes(source.excludes);
  // Moved into the vault: still on the disk, never backed up in the clear again.
  const vaulted = new Set(source.vaulted ?? []);
  // Looked up each time: a folder may have been added on its own, or stopped, since the last look.
  const skip = new Set([...(source.skipFolders ?? []), ...(await coveredFolders(dir, source))]);
  const leftOut = (path: string, isDir: boolean) =>
    excludes(path) || (isDir ? skip.has(path) : skip.has(inFolder(folderOf(path), LOOSE_FILES)));

  type Seen = { size: number; modifiedAt: number };
  const known = new Map<string, Seen>();
  // In the Trash, or deleted for good: still on the disk, and left alone until it changes there.
  const binned = new Map<string, Seen[]>();
  const forgotten = new Map<string, Seen[]>();
  const add = (map: Map<string, Seen[]>, key: string, { size, modifiedAt }: Seen) =>
    map.set(key, [...(map.get(key) ?? []), { size, modifiedAt }]);
  for (const f of await db.files.where("sourceId").equals(sourceId).toArray()) {
    // A file moved in Shinduk is still at its old place on the disk (ADR 0010).
    if (!f.trashedAt) known.set(diskPathOf(f), { size: f.size, modifiedAt: f.modifiedAt });
    else if (!f.replacedBy) add(binned, diskPathOf(f), f);
  }
  for (const f of source.forgotten ?? []) add(forgotten, f.key, f);
  const wasDeleted = async (path: string, file: File) => {
    const now = { size: file.size, modifiedAt: file.lastModified };
    if (binned.get(path)?.some((f) => sameOnDisk(f, now))) return true;
    return forgotten.size > 0 && forgotten.get(await vaultedKey(path))?.some((f) => sameOnDisk(f, now));
  };
  const pending = new Map<string, QueueItem>();
  for (const q of await db.queue.where("sourceId").equals(sourceId).toArray())
    if (q.state !== "done" && q.state !== "skipped") pending.set(q.path, q);

  const result: ScanResult = {
    seen: 0,
    queued: 0,
    bytes: 0,
    current: "",
    excluded: 0,
    unchanged: 0,
    settling: 0,
  };
  const seenPending = new Set<string>();
  const kept = new Set<string>();
  const keep = (path: string, handle: FileSystemFileHandle) => {
    const key = fileKey(sourceId, path);
    kept.add(key);
    liveFiles.set(key, handle);
  };
  let complete = true;
  // A Takeout folder is listed whole first: which photos are album copies is known only then.
  const albumCopies = source.takeout ? await planTakeoutScan(sourceId, dir, leftOut) : null;
  let batch: QueueItem[] = [];
  const flush = async () => {
    if (batch.length) await db.queue.bulkPut(batch);
    batch = [];
  };

  for await (const { path, handle } of walk(
    dir,
    "",
    leftOut,
    () => (result.excluded += 1),
    () => (complete = false),
  )) {
    options.signal?.throwIfAborted();
    result.seen += 1;
    result.current = path;
    const waiting = pending.get(path);
    if (waiting) {
      keep(path, handle);
      seenPending.add(path);
      await refreshWaiting(waiting, handle, result);
      continue;
    }
    if (
      (source.mediaOnly && !isMediaFile(path)) ||
      albumCopies?.has(path) ||
      (vaulted.size > 0 && vaulted.has(await vaultedKey(path)))
    ) {
      result.excluded += 1;
      continue;
    }
    let file: File;
    try {
      file = await handle.getFile();
    } catch {
      continue;
    }
    const prior = known.get(path);
    const same = prior && sameOnDisk(prior, { size: file.size, modifiedAt: file.lastModified });
    if (same || (!prior && (await wasDeleted(path, file)))) {
      result.unchanged += 1;
    } else if (stillChanging(file)) {
      result.settling += 1;
    } else if (file.size > 0) {
      const now = Date.now();
      keep(path, handle);
      batch.push({
        id: crypto.randomUUID(),
        sourceId,
        path,
        name: file.name,
        size: file.size,
        lastModified: file.lastModified,
        state: "queued",
        uploaded: 0,
        attempts: 0,
        error: null,
        createdAt: now,
        updatedAt: now,
        ...(prior ? { replaces: path } : {}),
      });
      result.queued += 1;
      result.bytes += file.size;
      if (batch.length >= 200) await flush();
    }
    if (result.seen % 50 === 0) options.onProgress?.({ ...result });
  }
  await flush();
  // Deleted or renamed on the disk before it was sent: nothing left to send.
  if (complete) {
    const own = fileKey(sourceId, "");
    for (const key of [...liveFiles.keys()]) if (key.startsWith(own) && !kept.has(key)) liveFiles.delete(key);
    const gone = [...pending.values()].filter(
      (q) => !seenPending.has(q.path) && (q.state === "queued" || q.state === "failed"),
    );
    await dropWaiting(db.queue.where("id").anyOf(gone.map((q) => q.id)));
  }
  await db.sources.update(sourceId, { lastScanAt: Date.now() });
  options.onProgress?.({ ...result });
  if (result.queued) await logActivity({ kind: "scan", text: `scan:${source.label}`, count: result.queued });
  return result;
}

/** Takes files that are not being sent right now out of the queue, with the pieces they left on Telegram. */
async function dropWaiting(rows: Collection<QueueItem, string, InsertType<QueueItem, "id">>): Promise<void> {
  const db = libraryDb();
  const dropped = await db.transaction("rw", db.queue, async () => {
    const still = await rows.filter((q) => q.state !== "reading" && q.state !== "uploading").toArray();
    await db.queue.bulkDelete(still.map((q) => q.id));
    return still;
  });
  for (const q of dropped) dropPieces(q.resume);
}

async function planTakeoutScan(
  sourceId: string,
  dir: FileSystemDirectoryHandle,
  leftOut: (path: string, isDir: boolean) => boolean,
): Promise<Set<string>> {
  const files: TakeoutFile[] = [];
  const none = () => undefined;
  for await (const { path, handle } of walk(dir, "", leftOut, none, none)) {
    if (!isMediaFile(path) && !path.toLowerCase().endsWith(".json")) continue;
    const file = await handle.getFile().catch(() => null);
    if (file) files.push({ path, size: file.size });
  }
  return new Set((await startTakeout(sourceId, files)).skip);
}

/** Dates, stars and albums from Google's JSON files, for Takeout files uploaded by now. */
export async function finishTakeouts(): Promise<number> {
  let changed = 0;
  for (const source of await libraryDb().sources.toArray()) {
    if (!source.takeout || source.removedAt || !(await takeoutWaiting(source.id))) continue;
    changed += await finishTakeout(source.id, (path) => fileFromSource(source.id, path));
  }
  return changed;
}

/** Adds a Takeout folder as a source that keeps no watch (an import happens once). */
export async function addTakeoutSource(handle: FileSystemDirectoryHandle): Promise<Source> {
  const source = await addFolderSource(handle, { autoSync: false, mediaOnly: true });
  await libraryDb().sources.update(source.id, { takeout: true });
  return { ...source, takeout: true };
}

function stillChanging(file: File): boolean {
  const age = Date.now() - file.lastModified;
  return age >= 0 && age < SETTLE_MS;
}

/**
 * A file already in the queue: if it changed meanwhile, the queue gets its new
 * size and date; if it failed, it is tried again, so nobody has to press Retry.
 */
async function refreshWaiting(
  item: QueueItem,
  handle: FileSystemFileHandle,
  result: ScanResult,
): Promise<void> {
  if (item.state !== "queued" && item.state !== "failed") return;
  const retry =
    item.state === "failed" &&
    (item.error === "file-missing" || Date.now() - item.updatedAt > FAILED_AGAIN_MS);
  if (item.state === "failed" && !retry) return;
  const file = await handle.getFile().catch(() => null);
  if (!file) return;
  if (stillChanging(file)) {
    result.settling += 1;
    return;
  }
  const changed = file.size !== item.size || Math.abs(file.lastModified - item.lastModified) >= 2000;
  if (!retry && !changed) return;
  const updated = await libraryDb()
    .queue.where("id")
    .equals(item.id)
    .filter((q) => q.state === item.state)
    .modify({
      size: file.size,
      lastModified: file.lastModified,
      ...(retry ? { state: "queued" as const, attempts: 0, error: null } : {}),
    });
  if (updated && retry) {
    result.queued += 1;
    result.bytes += file.size;
  }
}

export interface PickResult {
  /** New files put in the queue (or waiting ones picked again after the app closed). */
  queued: number;
  /** Already in the library (or picked twice): skipped without reading them in full. */
  already: number;
  /** Would not open (a phone sometimes hands back a few broken files in a big pick): left out. */
  unreadable: number;
}

/**
 * Queues files picked one by one (phone gallery, share target, drag and drop).
 * Each file's quick fingerprint (size + first and last 64 KiB) is checked
 * against the library first, so picking a whole gallery again only queues
 * what is new. Big picks stay in memory instead of being copied (picked.ts).
 */
export async function queuePicked(
  sourceId: string,
  groups: readonly { folder: string; files: readonly File[] }[],
  options: {
    onProgress?: (checked: number, total: number) => void;
    /** The words in a file, when they were read already. */
    text?: (file: File) => string | undefined;
  } = {},
): Promise<PickResult> {
  const db = libraryDb();
  const source = await db.sources.get(sourceId);
  const vault = source?.kind === "vault";
  const picked = groups.flatMap(({ folder, files }) =>
    files.filter((file) => file.size > 0).map((file) => ({ folder, file, quick: "" })),
  );
  const total = picked.length;
  const keepCopy = picked.reduce((n, p) => n + p.file.size, 0) <= KEEP_COPY_LIMIT;

  // A few at once: each read is small (128 KiB) but waits on the phone's storage.
  // One file that won't open leaves only itself out, never the whole pick.
  let unreadable = 0;
  await mapLimit(
    picked,
    FINGERPRINTS_AT_ONCE,
    async (p) => {
      p.quick = await quickFingerprint(p.file).catch((error: unknown) => {
        console.warn("Picked file could not be read:", p.file.name, error);
        unreadable += 1;
        return "";
      });
    },
    (done) => {
      if (done % 25 === 0) options.onProgress?.(done, total);
    },
  );
  options.onProgress?.(total, total);

  // A file whose copy on Telegram is gone is wanted again.
  const lost = await lostIds();
  // Vault files are never matched with plain ones (their copies are encrypted).
  const readable = picked.filter((p) => p.quick);
  const known = new Set<string>();
  /** What is behind each fingerprint: the hashes in the library, and the files of this pick. */
  const hashes = new Map<string, Set<string | null>>();
  const earlier = new Map<string, File[]>();
  /**
   * The fingerprint reads only a file's size and ends. That is enough for
   * photos and videos; a database or disk image can change in the middle alone,
   * so anything else is read whole before it counts as backed up.
   */
  const sameContent = async (file: File, quick: string): Promise<boolean> => {
    if (vault || isMediaFile(file.name)) return true;
    const mine = await hashOffThread(file).catch(() => null);
    if (mine === null) return false;
    if (hashes.get(quick)?.has(mine)) return true;
    for (const other of earlier.get(quick) ?? [])
      if ((await hashOffThread(other).catch(() => null)) === mine) return true;
    return false;
  };
  const quicks = [...new Set(readable.map((p) => p.quick))];
  for (let i = 0; i < quicks.length; i += 500) {
    await db.files
      .where("quick")
      .anyOf(quicks.slice(i, i + 500))
      .each((f) => {
        if (f.trashedAt || f.vault !== vault || lost.has(f.id)) return;
        known.add(f.quick);
        hashes.set(f.quick, (hashes.get(f.quick) ?? new Set()).add(f.hash));
      });
  }
  const waiting = new Map<string, QueueItem>();
  // Files lost when the app closed, by name: the iPhone's picker may hand back
  // a fresh copy (converted again) whose bytes, and so fingerprint, differ.
  const dropped = new Map<string, QueueItem>();
  await db.queue
    .where("sourceId")
    .equals(sourceId)
    .each((q) => {
      if (q.quick && q.state !== "done" && q.state !== "skipped") waiting.set(q.quick, q);
      if (q.state === "failed" && (q.error === "repick" || q.error === "unreadable")) dropped.set(q.name, q);
    });

  const now = Date.now();
  const items: QueueItem[] = [];
  const result: PickResult = { queued: 0, already: 0, unreadable };
  for (const { folder, file, quick } of readable) {
    if (known.has(quick) && (await sameContent(file, quick))) {
      result.already += 1;
      continue;
    }
    known.add(quick);
    earlier.set(quick, [...(earlier.get(quick) ?? []), file]);
    const pending = waiting.get(quick);
    if (pending) {
      // Picked again after the app closed: give the waiting item its file back.
      if (!pending.inbox) holdFile(pending.id, file);
      if (pending.state === "failed") {
        await db.queue.update(pending.id, { state: "queued", attempts: 0, error: null, updatedAt: now });
      }
      result.queued += 1;
      continue;
    }
    const same = dropped.get(file.name);
    if (same && same.state === "failed") {
      dropped.delete(file.name);
      holdFile(same.id, file);
      await db.queue.update(same.id, {
        state: "queued",
        attempts: 0,
        error: null,
        uploaded: 0,
        size: file.size,
        lastModified: file.lastModified || now,
        quick,
        inbox: inboxOf(file) ?? undefined,
        updatedAt: now,
      });
      result.queued += 1;
      continue;
    }
    const inbox = inboxOf(file);
    const text = options.text?.(file);
    const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const id = crypto.randomUUID();
    // Read from the picked file while the app stays open; the stored copy is for after a restart.
    holdFile(id, file);
    items.push({
      id,
      sourceId,
      path: folder ? `${folder}/${relative}` : relative,
      name: file.name,
      size: file.size,
      lastModified: file.lastModified || now,
      state: "queued",
      uploaded: 0,
      attempts: 0,
      error: null,
      createdAt: now,
      updatedAt: now,
      quick,
      ...(inbox ? { inbox } : {}),
      ...(text ? { text } : {}),
    });
  }
  for (let i = 0; i < items.length; i += 200) {
    await db.queue.bulkPut(items.slice(i, i + 200));
    await yieldToMain();
  }
  result.queued += items.length;
  // The copies are written after the queue is ready, so uploads start at once.
  if (keepCopy && items.length) keepCopies(items.map((item) => ({ id: item.id, file: heldOrNot(item.id) })));
  return result;
}

const FINGERPRINTS_AT_ONCE = 4;

let copying: Promise<void> = Promise.resolve();

/** Resolves once every copy queued so far is written (or given up). */
export function copiesWritten(): Promise<void> {
  return copying;
}

/** A file in the Android app's inbox has its copy there already, and has no bytes of its own to store. */
const heldOrNot = (id: string) => {
  const file = heldFile(id);
  return file && !inboxOf(file) ? file : null;
};

/**
 * Keeps a copy of each small pick in browser storage, so it can still be
 * uploaded after the app closes. One file at a time in the background, the
 * last picked first (those wait longest); a file already uploaded needs none.
 * Until its copy is written a file is read from the pick itself, as big picks
 * always are.
 */
export function keepCopies(list: { id: string; file: File | null }[]): void {
  const db = libraryDb();
  copying = copying.then(async () => {
    for (const { id, file } of [...list].reverse()) {
      if (!file) continue;
      try {
        await db.transaction("rw", db.queue, async () => {
          const item = await db.queue.get(id);
          if (!item || item.blob || item.state === "done" || item.state === "skipped") return;
          await db.queue.update(id, { blob: file });
        });
      } catch (error) {
        // Usually storage is full: the rest stay in memory only, as a big pick does.
        console.warn("Could not keep copies of picked files:", error);
        return;
      }
      await yieldToMain();
    }
  });
}

/** Queues picked files into one folder; returns how many were queued. */
export async function queuePickedFiles(
  sourceId: string,
  files: Iterable<File>,
  folder = "",
): Promise<number> {
  return (await queuePicked(sourceId, [{ folder, files: [...files] }])).queued;
}

/**
 * Puts files from the Android app's inbox in the queue, which reads them from
 * there until they are sent. Those it doesn't want (backed up already) go.
 */
export async function queueInbox(
  sourceId: string,
  groups: readonly { folder: string; files: readonly File[] }[],
  options: Parameters<typeof queuePicked>[2] = {},
): Promise<PickResult> {
  const result = await queuePicked(sourceId, groups, options);
  const wanted = await inboxInQueue();
  const docs = groups.flatMap(({ files }) => files.flatMap((file) => inboxOf(file)?.doc ?? []));
  await dropInbox(docs.filter((doc) => !wanted.has(doc)));
  return result;
}

/** Inbox files the queue has, those just sent too: their copy is on its way out. */
export async function inboxInQueue(): Promise<Set<string>> {
  const waiting = await libraryDb()
    .queue.filter((q) => q.inbox !== undefined)
    .toArray();
  return new Set(waiting.flatMap((q) => q.inbox?.doc ?? []));
}

/**
 * Stops backing up a folder, here and on the person's other devices. The
 * source stays, marked, so its files keep their folder in Files.
 */
export async function removeSource(sourceId: string): Promise<void> {
  const db = libraryDb();
  const now = Date.now();
  const stopped = await folderHandle(sourceId);
  // A folder around it, backed up too, must not start on it now.
  for (const { sourceId: outerId, handle } of stopped ? await db.handles.toArray() : []) {
    if (outerId === sourceId || !stopped) continue;
    const path = await pathInside(liveFolders.get(outerId) ?? handle, stopped);
    const outer = path ? await db.sources.get(outerId) : undefined;
    if (path && outer)
      await db.sources.update(outerId, { skipFolders: [...new Set([...(outer.skipFolders ?? []), path])] });
  }
  await db.sources.update(sourceId, { removedAt: now, changedAt: now, autoSync: false });
  await letGoOfFolder(sourceId);
  await markDirty();
}

/** Drops a stopped folder's access and whatever still waits to upload from it. */
async function letGoOfFolder(sourceId: string): Promise<void> {
  const db = libraryDb();
  const stored = await db.handles.get(sourceId);
  if (stored) await forgetFolder(stored.handle).catch(() => undefined);
  liveFolders.delete(sourceId);
  await dropWaiting(db.queue.where("sourceId").equals(sourceId));
  await db.transaction("rw", [db.handles, db.queue], async () => {
    await db.queue.where("sourceId").equals(sourceId).delete();
    await db.handles.delete(sourceId);
  });
}

/** Folders whose backup was stopped on another device: this one lets go of them too. */
export async function letGoOfStopped(): Promise<void> {
  const db = libraryDb();
  for (const source of await db.sources.filter((s) => Boolean(s.removedAt)).toArray()) {
    const held = await db.handles.get(source.id);
    const waiting = await db.queue.where("sourceId").equals(source.id).count();
    if (held || waiting) await letGoOfFolder(source.id);
  }
}

type ObserverCtor = new (cb: (records: unknown[]) => void) => {
  observe: (h: FileSystemHandle, o?: { recursive?: boolean }) => Promise<void>;
  disconnect: () => void;
};

/** Watches a folder for changes where the browser supports FileSystemObserver (Chrome 133+). */
export async function watchFolder(sourceId: string, onChange: () => void): Promise<(() => void) | null> {
  const Observer = (globalThis as unknown as { FileSystemObserver?: ObserverCtor }).FileSystemObserver;
  const dir = await folderHandle(sourceId);
  if (!Observer || !dir) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const observer = new Observer(() => {
    clearTimeout(timer);
    timer = setTimeout(onChange, 4000);
  });
  try {
    await observer.observe(dir, { recursive: true });
  } catch {
    return null;
  }
  return () => {
    clearTimeout(timer);
    observer.disconnect();
  };
}
