import Dexie, { type EntityTable, type Table } from "dexie";
import { noteFileChanges, type FileChange } from "./file-changes";
import type {
  ActivityEntry,
  AlbumEntry,
  AlbumItem,
  DropEntry,
  FaceEntry,
  FaceScan,
  FileEntry,
  LookEntry,
  PersonEntry,
  QueueItem,
  ShareEntry,
  Source,
  SourceHandle,
} from "./types";

/**
 * The local index (ADR 0008). Everything the UI shows is read from here, so
 * browsing is instant and works offline; Telegram is only touched to move bytes.
 */
export class LibraryDb extends Dexie {
  files!: EntityTable<FileEntry, "id">;
  sources!: EntityTable<Source, "id">;
  handles!: EntityTable<SourceHandle, "sourceId">;
  queue!: EntityTable<QueueItem, "id">;
  activity!: EntityTable<ActivityEntry, "id">;
  meta!: EntityTable<{ key: string; value: unknown }, "key">;
  thumbs!: EntityTable<{ fileId: string; blob: Blob; at: number }, "fileId">;
  shares!: EntityTable<ShareEntry, "id">;
  /** People (src/features/people): faces stay on this device; names go in the index backup (people-marks.ts). */
  faces!: EntityTable<FaceEntry, "id">;
  people!: EntityTable<PersonEntry, "id">;
  faceScans!: EntityTable<FaceScan, "fileId">;
  /** Custom albums (src/features/albums): part of the index backup. */
  albums!: EntityTable<AlbumEntry, "id">;
  albumItems!: Table<AlbumItem, [string, string]>;
  /** Files changed since the last whole index backup; written by noteFileChanges only. */
  changes!: EntityTable<FileChange, "id">;
  /** How each photo looks, to find look-alikes (src/features/files/look-alike-scan.ts). Stays on this device. */
  looks!: EntityTable<LookEntry, "fileId">;
  /** Guest upload folders (src/features/drops): part of the index backup. */
  drops!: EntityTable<DropEntry, "id">;
  /** Light copies of new photos until they are sent (light-copies.ts). */
  lights!: EntityTable<{ fileId: string; blob: Blob; at: number }, "fileId">;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      files:
        "id, sourceId, [sourceId+path], hash, quick, kind, date, size, uploadedAt, trashedAt, favorite, vault",
      sources: "id, kind, createdAt",
      handles: "sourceId",
      queue: "id, state, sourceId, [sourceId+path], createdAt",
      activity: "++id, at, kind",
      meta: "key",
      thumbs: "fileId, at",
    });
    this.version(2).stores({ shares: "id, createdAt, expiresAt" });
    this.version(3).stores({ faces: "id, fileId, personId", people: "id, faces", faceScans: "fileId" });
    this.version(4).stores({
      files:
        "id, sourceId, [sourceId+path], [sourceId+originPath], hash, quick, kind, date, size, uploadedAt, trashedAt, favorite, vault",
      albums: "id, updatedAt",
      albumItems: "[albumId+fileId], albumId, fileId",
    });
    // For big libraries: the next upload, the newest waiting ones, counts per folder and a photo's
    // name are found without reading every row.
    this.version(5).stores({
      files:
        "id, sourceId, [sourceId+path], [sourceId+originPath], name, hash, quick, kind, date, size, uploadedAt, trashedAt, favorite, vault",
      queue:
        "id, state, sourceId, [sourceId+path], createdAt, [state+createdAt+id], [state+updatedAt], [sourceId+state], error",
    });
    this.version(6).stores({ changes: "id" });
    this.version(7).stores({
      files:
        "id, sourceId, [sourceId+path], [sourceId+originPath], name, hash, quick, kind, date, size, uploadedAt, trashedAt, favorite, vault, replacedBy",
    });
    this.version(8).stores({ looks: "fileId", drops: "id, createdAt" });
    this.version(9).stores({ lights: "fileId, at" });
    this.use(noteFileChanges);
  }
}

let db: LibraryDb | null = null;
let dbOwner: number | null = null;

/** One database per Telegram account, so two people sharing a browser never see each other's index. */
export function libraryDb(userId?: number): LibraryDb {
  if (userId !== undefined && userId !== dbOwner) {
    db?.close();
    db = new LibraryDb(`shinduk-library-${String(userId)}`);
    dbOwner = userId;
  }
  if (!db) throw new Error("Library is not open: sign in first");
  return db;
}

export function hasLibraryDb(): boolean {
  return db !== null;
}

export async function closeLibraryDb(options: { delete?: boolean } = {}): Promise<void> {
  if (!db) return;
  const current = db;
  db = null;
  dbOwner = null;
  if (options.delete) await current.delete();
  else current.close();
}

// ── meta helpers ─────────────────────────────────────────────────────────────

export const META = {
  libraryChatId: "libraryChatId",
  systemTopicId: "systemTopicId",
  vaultTopicId: "vaultTopicId",
  phoneTopicId: "phoneTopicId",
  /** Empty look-alike rows of an earlier version were looked at again. */
  looksAgain: "looksAgain",
  lastBackupAt: "lastBackupAt",
  lastBackupMessageId: "lastBackupMessageId",
  dirtySince: "dirtySince",
  /** The last change: one made while a backup is on its way needs another backup. */
  dirtyAt: "dirtyAt",
  /** The last whole index backup of this device (IndexBase). */
  indexBase: "indexBase",
  /** Messages with the changes sent after it, newest first. */
  changesHistory: "changesHistory",
  vaultKeys: "vaultKeys",
  /** Keys of vaults made apart from the first one (VaultKeys[]). */
  otherVaults: "otherVaults",
  /** This device's message with the wrapped keys in the Vault topic. */
  vaultKeysSent: "vaultKeysSent",
  lastPhoneBackupAt: "lastPhoneBackupAt",
  inviteCode: "inviteCode",
  /** The app lock of this device (src/features/app-lock). */
  appLock: "appLock",
  premium: "premium",
  /** Renamed files whose Telegram captions still carry the old path. */
  captionEdits: "captionEdits",
  /** The People grouping rules this device's faces were last grouped with. */
  peopleGrouping: "peopleGrouping",
  /** This browser's id, written into its index backups so other devices can tell them apart. */
  deviceId: "deviceId",
  /** Other devices' index backups already merged here (message ids). */
  mergedBackups: "mergedBackups",
  /** Files deleted for good (ids), so another device's backup never brings them back. */
  deletedFiles: "deletedFiles",
  /** Albums deleted here or on another device ({ id, at }), so no backup brings them back. */
  deletedAlbums: "deletedAlbums",
  /** Names of people from every device, with where their faces are (PeopleMarks). */
  peopleMarks: "peopleMarks",
  /** Names came in from another device and are not on this device's faces yet. */
  peopleMarksNew: "peopleMarksNew",
  /** This device's names were put in a backup once (names given before they were shared). */
  peopleShared: "peopleShared",
  /** When this device last looked whether everything is still on Telegram (src/features/backup-check). */
  backupCheck: "backupCheck",
  /** Files that look found missing there (ids). */
  lostFiles: "lostFiles",
  /** Joined files of light copies deleted from Telegram, or still to be (DeadLights[]). */
  deadLights: "deadLights",
  /** Since when saving the index to Telegram fails; null once it works again. */
  indexFailedSince: "indexFailedSince",
  /** The parts of the index this device's last backup had (INDEX_PARTS). */
  indexParts: "indexParts",
  /** The next index backup is whole and takes the place of all earlier ones. */
  indexAfresh: "indexAfresh",
} as const;

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const row = await libraryDb().meta.get(key);
  return row?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await libraryDb().meta.put({ key, value });
}

export async function logActivity(entry: Omit<ActivityEntry, "id" | "at">): Promise<void> {
  const table = libraryDb().activity;
  await table.add({ ...entry, at: Date.now() });
  // Keep the log small.
  const count = await table.count();
  if (count > 500) {
    const old = await table
      .orderBy("at")
      .limit(count - 500)
      .primaryKeys();
    await table.bulkDelete(old);
  }
}

/** Marks the index as changed so the backup scheduler uploads a new snapshot. */
export async function markDirty(): Promise<void> {
  const since = await getMeta<number>(META.dirtySince);
  const now = Date.now();
  if (!since) await setMeta(META.dirtySince, now);
  await setMeta(META.dirtyAt, now);
}
