import { libraryDb, logActivity, type QueueItem, type Source } from "@/features/library";
import { compileExcludes, DEFAULT_EXCLUDES } from "./exclude";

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

export async function pickFolder(): Promise<FileSystemDirectoryHandle | null> {
  const picker = (window as unknown as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker;
  if (!picker) return null;
  try {
    return await picker({ id: "shinduk-backup", mode: "read", startIn: "pictures" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
}

export async function addFolderSource(
  handle: FileSystemDirectoryHandle,
  options: { autoSync: boolean },
): Promise<Source> {
  const db = libraryDb();
  for (const existing of await db.handles.toArray()) {
    if (await existing.handle.isSameEntry(handle).catch(() => false)) {
      const source = await db.sources.get(existing.sourceId);
      if (source) return source;
    }
  }
  const source: Source = {
    id: crypto.randomUUID().slice(0, 12),
    kind: "folder",
    label: handle.name,
    topicId: null,
    createdAt: Date.now(),
    lastScanAt: null,
    autoSync: options.autoSync,
    excludes: [...DEFAULT_EXCLUDES],
  };
  await db.transaction("rw", [db.sources, db.handles], async () => {
    await db.sources.add(source);
    await db.handles.put({ sourceId: source.id, handle });
  });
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

export async function folderPermission(sourceId: string, ask = false): Promise<PermissionStatus> {
  const row = await libraryDb().handles.get(sourceId);
  if (!row) return "missing";
  const handle = row.handle as PermissionedHandle;
  if (!handle.queryPermission) return "granted";
  const state = await handle.queryPermission({ mode: "read" });
  if (state === "granted" || !ask || !handle.requestPermission) return state;
  return handle.requestPermission({ mode: "read" });
}

async function resolveFile(dir: FileSystemDirectoryHandle, path: string): Promise<File | null> {
  const segments = path.split("/").filter(Boolean);
  const name = segments.pop();
  if (!name) return null;
  let current = dir;
  try {
    for (const segment of segments) current = await current.getDirectoryHandle(segment);
    return await (await current.getFileHandle(name)).getFile();
  } catch {
    return null;
  }
}

/** Opens a file of a folder source again (uploads resume after a reload). */
export async function fileFromSource(sourceId: string, path: string): Promise<File | null> {
  const row = await libraryDb().handles.get(sourceId);
  if (!row) return null;
  return resolveFile(row.handle, path);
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
}

async function* walk(
  dir: FileSystemDirectoryHandle,
  prefix: string,
  excluded: (path: string, isDir: boolean) => boolean,
  onExcluded: () => void,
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
    if (isDir) yield* walk(entry as FileSystemDirectoryHandle, path, excluded, onExcluded);
    else yield { path, handle: entry as FileSystemFileHandle };
  }
}

/**
 * Walks a folder source and queues every new or changed file. "Changed" is
 * judged by size + modified time against the index, so a rescan of an
 * unchanged folder reads no file contents at all.
 */
export async function scanFolderSource(
  sourceId: string,
  options: { onProgress?: (p: ScanProgress) => void; signal?: AbortSignal } = {},
): Promise<ScanResult> {
  const db = libraryDb();
  const source = await db.sources.get(sourceId);
  const row = await db.handles.get(sourceId);
  if (!source || !row) throw new Error("source-missing");
  const excludes = compileExcludes(source.excludes);

  const known = new Map<string, { size: number; modifiedAt: number }>();
  await db.files
    .where("sourceId")
    .equals(sourceId)
    .each((f) => {
      if (!f.trashedAt) known.set(f.path, { size: f.size, modifiedAt: f.modifiedAt });
    });
  const pending = new Set<string>();
  await db.queue
    .where("sourceId")
    .equals(sourceId)
    .each((q) => {
      if (q.state !== "done" && q.state !== "skipped") pending.add(q.path);
    });

  const result: ScanResult = { seen: 0, queued: 0, bytes: 0, current: "", excluded: 0, unchanged: 0 };
  let batch: QueueItem[] = [];
  const flush = async () => {
    if (batch.length) await db.queue.bulkPut(batch);
    batch = [];
  };

  for await (const { path, handle } of walk(row.handle, "", excludes, () => (result.excluded += 1))) {
    options.signal?.throwIfAborted();
    result.seen += 1;
    result.current = path;
    if (pending.has(path)) continue;
    let file: File;
    try {
      file = await handle.getFile();
    } catch {
      continue;
    }
    const prior = known.get(path);
    if (prior && prior.size === file.size && Math.abs(prior.modifiedAt - file.lastModified) < 2000) {
      result.unchanged += 1;
    } else if (file.size > 0) {
      const now = Date.now();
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
  await db.sources.update(sourceId, { lastScanAt: Date.now() });
  options.onProgress?.({ ...result });
  if (result.queued) await logActivity({ kind: "scan", text: `scan:${source.label}`, count: result.queued });
  return result;
}

/** Queues files picked one by one (phone gallery, share target, drag and drop). */
export async function queuePickedFiles(
  sourceId: string,
  files: Iterable<File>,
  folder = "",
): Promise<number> {
  const db = libraryDb();
  const now = Date.now();
  const items: QueueItem[] = [];
  for (const file of files) {
    if (file.size === 0) continue;
    const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const path = folder ? `${folder}/${relative}` : relative;
    items.push({
      id: crypto.randomUUID(),
      sourceId,
      path,
      name: file.name,
      size: file.size,
      lastModified: file.lastModified || now,
      state: "queued",
      uploaded: 0,
      attempts: 0,
      error: null,
      createdAt: now,
      updatedAt: now,
      blob: file,
    });
  }
  await db.queue.bulkPut(items);
  return items.length;
}

export async function removeSource(sourceId: string): Promise<void> {
  const db = libraryDb();
  await db.transaction("rw", [db.sources, db.handles, db.queue], async () => {
    await db.queue.where("sourceId").equals(sourceId).delete();
    await db.handles.delete(sourceId);
    await db.sources.delete(sourceId);
  });
}

type ObserverCtor = new (cb: (records: unknown[]) => void) => {
  observe: (h: FileSystemHandle, o?: { recursive?: boolean }) => Promise<void>;
  disconnect: () => void;
};

/** Watches a folder for changes where the browser supports FileSystemObserver (Chrome 133+). */
export async function watchFolder(sourceId: string, onChange: () => void): Promise<(() => void) | null> {
  const Observer = (globalThis as unknown as { FileSystemObserver?: ObserverCtor }).FileSystemObserver;
  const row = await libraryDb().handles.get(sourceId);
  if (!Observer || !row) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const observer = new Observer(() => {
    clearTimeout(timer);
    timer = setTimeout(onChange, 4000);
  });
  try {
    await observer.observe(row.handle, { recursive: true });
  } catch {
    return null;
  }
  return () => {
    clearTimeout(timer);
    observer.disconnect();
  };
}
