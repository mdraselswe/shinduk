import type { InboxFile } from "@/infrastructure/native";
import type { UploadCheckpoint } from "@/infrastructure/telegram";
import type { FileKind } from "./kinds";

/** Where a file came from: a PC folder, a phone pick, the vault, a linked chat. */
export type SourceKind = "folder" | "device" | "vault" | "linked";

export interface RemotePart {
  /** Telegram chat (the library supergroup, or a linked chat) */
  chatId: number;
  messageId: number;
  size: number;
}

/** What of a file can change after its backup: where it is, trash and versions, the star, its date. */
export type ChangeGroup = "place" | "trash" | "star" | "date";

export interface FileEntry {
  id: string;
  sourceId: string;
  /** Relative path inside the source, POSIX style. For vault files this is encrypted at rest. */
  path: string;
  /**
   * Where the file is on the PC, for a file of a PC folder moved in Shinduk
   * (ADR 0010). Unset while `path` is still that place. Scans and uploads
   * match the disk by `originPath ?? path`.
   */
  originPath?: string;
  /**
   * When its folder, name, trash or favourite last changed here (ADR 0010).
   * Merging another device's backup, the newer of the two wins for those.
   */
  changedAt?: number;
  /** The same for each group on its own (changed.ts). Unset: `changedAt` counts for all of them. */
  changed?: Partial<Record<ChangeGroup, number>>;
  name: string;
  size: number;
  mime: string;
  kind: FileKind;
  modifiedAt: number;
  takenAt: number | null;
  /** effectiveDate(): capture date if plausible, else modified time. Indexed for the timeline. */
  date: number;
  /** SHA-256 of the whole file, base64url */
  hash: string | null;
  /** size + first/last 64 KiB fingerprint, base64url */
  quick: string;
  parts: RemotePart[];
  vault: boolean;
  uploadedAt: number;
  trashedAt: number | null;
  /**
   * Set on an earlier version of a file: the id of the one that replaced it.
   * Such a copy stays hidden (`trashedAt` is when it was replaced); see ADR 0013.
   */
  replacedBy?: string;
  favorite: boolean;
  /** Photo/video width and height, when known. */
  width?: number;
  height?: number;
  /** Video/audio duration in seconds, when known. */
  duration?: number;
  /** Average colour of a photo or video frame ("#rrggbb"), shown while the thumbnail loads. */
  tint?: string;
  /** The words in it, read on a device of this person (src/features/read-text). Never on a vault file. */
  text?: string;
  textAt?: number;
  /** Where its light copy is (light-copies.ts). Never on a vault file. */
  light?: LightPlace;
}

/** A piece of a file on Telegram that joins many light copies. */
export interface LightPlace {
  chatId: number;
  messageId: number;
  offset: number;
  length: number;
}

export interface Source {
  id: string;
  kind: SourceKind;
  label: string;
  /** Forum topic (top message id) in the library supergroup */
  topicId: number | null;
  createdAt: number;
  lastScanAt: number | null;
  autoSync: boolean;
  excludes: string[];
  /** Back up only photos and videos from this folder (the "whole PC" backup). */
  mediaOnly?: boolean;
  /** A Google Takeout folder: albums and dates come from Google's JSON files (src/features/uploader/takeout.ts). */
  takeout?: boolean;
  /**
   * Folders inside this one that the person left out, by their path in it. "."
   * stands for the files that are in no folder, "Trips/." for those right inside Trips. Kept apart from `excludes`, where
   * a name with "*" or "#" in it would mean something else.
   */
  skipFolders?: string[];
  /** For linked chats: the chat they mirror. */
  chatId?: number;
  /** Its backup was stopped: no device looks at the folder any more; its files stay in the library. */
  removedAt?: number;
  /** When it was last renamed or stopped: across devices the newer one wins. */
  changedAt?: number;
  /**
   * Files of this folder moved into the vault: not backed up again, though they
   * are still on the disk. Kept as `vaultedKey(path)`, as the index backup is not
   * encrypted and must not name vault files.
   */
  vaulted?: string[];
  /**
   * Files of this folder deleted for good in Shinduk while they are still on the
   * disk: not backed up again until they change there.
   */
  forgotten?: ForgottenFile[];
}

/** One version of a file on the disk that stays out of the backup. `key`: `vaultedKey(path)`, never the name. */
export interface ForgottenFile {
  key: string;
  size: number;
  modifiedAt: number;
}

/** Folder handles can't be serialised into the index backup, so they live in their own table. */
export interface SourceHandle {
  sourceId: string;
  handle: FileSystemDirectoryHandle;
}

/**
 * A half-finished upload. Only good for the very same content: the same `hash`,
 * or, while the hash is still being made from the bytes sent, the same
 * fingerprint and date.
 */
export interface UploadResume {
  hash: string | null;
  quick?: string;
  modified?: number;
  /** The unfinished hash, at or past the last part sent. */
  hashed?: { at: number; state: Uint8Array } | undefined;
  /** The library id its captions already carry. */
  id: string;
  /** Size of the pieces it is split into; fixed once the first piece is sent. */
  limit: number;
  /** Pieces sent for good: messages in the library group no file points to yet. */
  parts: RemotePart[];
  /** The piece that was on its way. */
  open?: UploadCheckpoint | undefined;
}

export type QueueState = "queued" | "reading" | "uploading" | "paused" | "done" | "failed" | "skipped";

export interface QueueItem {
  id: string;
  sourceId: string;
  path: string;
  name: string;
  size: number;
  lastModified: number;
  state: QueueState;
  /** bytes uploaded so far (all parts) */
  uploaded: number;
  attempts: number;
  error: string | null;
  createdAt: number;
  updatedAt: number;
  /** Files picked on a phone have no folder handle; small picks keep the File itself (IndexedDB stores Blobs). */
  blob?: File;
  /** Shared with the Android app or scanned there: where the app keeps it until it is sent. */
  inbox?: InboxFile | undefined;
  /** The words in it, read before it was sent. */
  text?: string;
  /** Quick fingerprint of a picked file, to match it when the same file is picked again. */
  quick?: string;
  /** When set, this upload replaces a changed file. */
  replaces?: string;
  /** After a lost connection: not tried again before this time (ms). */
  retryAt?: number;
  /** What of it is already on Telegram, when it was cut half-way. */
  resume?: UploadResume;
  /** Result once done. */
  fileId?: string;
  skipReason?: "duplicate" | "excluded" | "unchanged";
  /** Moving into the vault: the library files that are deleted once this vault copy is up. */
  moveFrom?: string[];
}

export interface ActivityEntry {
  id?: number;
  at: number;
  kind: "upload" | "delete" | "restore" | "share" | "scan" | "vault" | "error" | "signin";
  text: string;
  count?: number;
}

/** What gets backed up to Telegram so a new device can restore the library. */
export interface IndexSnapshot {
  format: "shinduk-index";
  version: 1;
  exportedAt: number;
  libraryChatId: number;
  sources: Source[];
  files: FileEntry[];
  vault: VaultKeys | null;
  /** Vaults made apart from that one, on a device that hadn't heard of it (rare; older backups have none). */
  otherVaults?: VaultKeys[];
  /** The beta invite this account joined with, so a new device doesn't ask again. */
  inviteCode?: string;
  /** The device that wrote it (older backups have none). */
  deviceId?: string;
  /** Files deleted for good on that device, so other devices drop them too. */
  deleted?: string[];
  /** Custom albums (older backups have none; older app versions ignore it). */
  albums?: AlbumsSnapshot;
  /** People's names (older backups have none; left out while People is off). Never face descriptors. */
  people?: PeopleMarks;
  /**
   * Set when `files` has only what changed after this device's last whole
   * backup (message `base`): `gone` files are no longer in its list.
   */
  changes?: { base: number; gone: string[] };
  /** Share links made on any device (older backups have none). Links to vault files stay on their device. */
  shares?: ShareEntry[];
  /** Guest upload folders and their links (docs/adr/0014; older backups have none). */
  drops?: DropEntry[];
}

/** A guest upload folder (docs/adr/0014). Its keys are here: the index is how the owner's devices share them. */
export interface DropEntry {
  id: string;
  name: string;
  /** Its private Telegram group. */
  chatId: number;
  ownerSecret: string;
  /** Encrypts the owner's own uploads and the guests' names. */
  ownerKey: string;
  createdAt: number;
  closedAt?: number;
  /** Opened again after it was closed: the later of the two counts. */
  reopenedAt?: number;
  guests: DropGuestEntry[];
  /** Public view-only links. */
  views?: DropViewEntry[];
}

export interface DropViewEntry {
  id: string;
  token: string;
  /** Opens the link's record on the relay; it is in the link. */
  key: string;
  /** The folders it shows, as made; absent: everything, new files too. */
  folders?: string[];
  /** Whose files its record on the relay opens (guest ids). */
  senders?: string[];
  /** Guests can find their photos with a selfie: this device keeps the link's face index. */
  faces?: boolean;
  expiresAt: number;
  hasPassword: boolean;
  createdAt: number;
  revokedAt?: number;
}

export interface DropGuestEntry {
  id: string;
  label: string;
  token: string;
  /** Encrypts what this guest sends; it is in their link. */
  key: string;
  expiresAt: number;
  quota: number;
  hasPassword: boolean;
  createdAt: number;
  revokedAt?: number;
}

/** A photo's look (src/lib/look-alike.ts), kept on this device: "" when it has none to compare. */
export interface LookEntry {
  fileId: string;
  hash: string;
  at: number;
}

/** Where a named person's face is: a photo and a place in it. Not what the face looks like. */
export interface FaceMark {
  fileId: string;
  box: [number, number, number, number];
}

/** Someone named or hidden by hand, as devices tell each other (ADR 0009). */
export interface PersonMark {
  id: string;
  name: string | null;
  hidden: boolean;
  /** The last change by hand: the newer one wins. */
  updatedAt: number;
  faces: FaceMark[];
  /** Faces taken out of this person by hand ("Not this person"). */
  not?: FaceMark[];
}

export interface PeopleMarks {
  people: PersonMark[];
  /** People put together with another one ("Same person"): id, the one they became, when. */
  merged?: { id: string; into: string; at: number }[];
}

/** A custom album: a list of files, nothing more (ADR 0010). Removing it never touches the files. */
export interface AlbumEntry {
  id: string;
  name: string;
  /** The photo shown on the album; the newest photo when unset or gone. */
  coverFileId?: string;
  createdAt: number;
  /** Changes on every rename, add and remove. */
  updatedAt: number;
  /**
   * When its name last changed. With it set on both sides, two devices' albums
   * are joined (name, cover and each file on its own); without it, on an album
   * from an older version of the app, the newer album wins as a whole.
   */
  namedAt?: number;
  /** When its cover was last chosen. */
  coverAt?: number;
  /** Files taken out of it lately, so another device doesn't bring them back. */
  removed?: AlbumRemoval[];
}

export interface AlbumRemoval {
  fileId: string;
  at: number;
}

/** One file in one album. */
export interface AlbumItem {
  albumId: string;
  fileId: string;
  addedAt: number;
}

export interface AlbumsSnapshot {
  albums: AlbumEntry[];
  items: AlbumItem[];
  /** Albums deleted (id and when), so another device's backup doesn't bring them back. */
  deleted?: AlbumTombstone[];
}

export interface AlbumTombstone {
  id: string;
  at: number;
}

export interface VaultKeys {
  /** PBKDF2 salt, base64url */
  salt: string;
  iterations: number;
  byPassword: { iv: string; data: string };
  byRecovery: { iv: string; data: string };
  createdAt: number;
  /** When the password and the recovery key were last changed: across devices the newer one wins. */
  passwordAt?: number;
  recoveryAt?: number;
}

/** A share link this person made (the link holds the key). */
export interface ShareEntry {
  id: string;
  fileIds: string[];
  name: string;
  size: number;
  url: string;
  ownerSecret: string;
  createdAt: number;
  expiresAt: number;
  maxDownloads: number | null;
  hasPassword: boolean;
  /** Has a file of the vault: kept on this device, as the index backup is not encrypted. */
  vault?: boolean;
}

/** A face found in a photo's thumbnail, on this device (src/features/people). */
export interface FaceEntry {
  id: string;
  fileId: string;
  personId: string;
  /** Where the face is, as fractions of the thumbnail: x, y, width, height. */
  box: [number, number, number, number];
  score: number;
  /** The face's descriptor (1024 numbers): close descriptors, same person. */
  embedding: Float32Array;
  /** Not made any more (it came out black on iPhones): the face is shown from the thumbnail. */
  crop?: Blob;
  /** Taken out of a person by hand on this device: another device's names leave it alone. */
  fixed?: boolean;
  at: number;
}

/** A group of faces that look like one person. */
export interface PersonEntry {
  id: string;
  name: string | null;
  /** Mean descriptor of the person's faces. */
  centroid: Float32Array;
  faces: number;
  coverFaceId: string;
  hidden: boolean;
  createdAt: number;
  /** The last change by hand (name, hide, merge, faces taken out); unset when never touched. */
  updatedAt?: number;
  /** Faces taken out of this person by hand: no device puts them back. */
  not?: FaceMark[];
}

/** A photo already looked at for faces (with the model version that looked). */
export interface FaceScan {
  fileId: string;
  version: number;
  faces: number;
  at: number;
}
