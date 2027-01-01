import {
  buildCaption,
  effectiveDate,
  ensureSourceTopic,
  baseName,
  fileAtDiskPath,
  keepLight,
  kindOf,
  placeDiskFile,
  libraryDb,
  logActivity,
  markDirty,
  META,
  getMeta,
  setMeta,
  mimeOf,
  lostIds,
  stillOnTelegram,
  newVersion,
  repairTopics,
  replaceLost,
  type FileEntry,
  type NewCopy,
  type QueueItem,
  type RemotePart,
  type Source,
  type UploadResume,
} from "@/features/library";
import { site } from "@/config";
import { formatter, translator } from "@/i18n";
import {
  checkpointLapsed,
  RESUMABLE_FROM,
  telegram,
  TgAuthError,
  UploadExpiredError,
  type UploadCheckpoint,
} from "@/infrastructure/telegram";
import { AndroidFile, dropInbox, inMemory, openInbox } from "@/infrastructure/native";
import { encryptBlob, encryptedSize } from "@/lib/crypto";
import { bytesHash, quickFingerprint, readBytes, runningHash, type RunningHash } from "./hashing";
import { followOnDisk, movedOnDisk } from "./disk-moves";
import { hashOffThread } from "./media-worker-client";
import { readMediaInfo } from "./media-info";
import { nextQueued } from "./next-item";
import { dropPieces } from "./pieces";
import { maxPartSize, partFileName, planParts, SAFE_PIECE, type PartPlan } from "./parts";
import { heldFile, holdFile, numberedPath, releaseFile } from "./picked";
import {
  battery,
  connectionType,
  holdReason,
  onConnectionChange,
  onUploadPrefsChange,
  setUploadsPaused,
  uploadPrefs,
  uploadsPaused,
  type BatteryInfo,
  type HoldReason,
} from "./upload-prefs";
import { fileFromSource, folderPermission } from "./sources";

/**
 * The upload queue (ADR 0008). Items live in IndexedDB, so a reload or a
 * crash never loses the plan; this engine works through them while the app is
 * open: hash → skip duplicates → read dates/thumbnail → (encrypt) → split →
 * send each part as a document → write the index entry. A file is read once
 * where that is possible: a small one is kept in memory, a big new one is
 * hashed from the bytes as they are sent.
 */

export interface ActiveUpload {
  id: string;
  name: string;
  size: number;
  done: number;
  phase: "reading" | "uploading";
  speed: number;
}

export interface EngineSnapshot {
  running: boolean;
  paused: boolean;
  active: ActiveUpload[];
  /** bytes per second, smoothed */
  speed: number;
  lastError: string | null;
  /** files uploaded in this session */
  sessionDone: number;
  lastFinishedAt: number | null;
  /** Nothing gets through to Telegram although there is internet: tried again by itself. */
  stuck: boolean;
  /** Uploads wait for Wi-Fi or a charger (Settings → Backup), or for Telegram; null when they don't. */
  holding: QueueHold | null;
  /** While Telegram holds the queue: when it carries on by itself. */
  resumeAt: number | null;
}

/** Why the whole queue waits: no internet, Wi-Fi or a charger (Settings → Backup), or a long pause Telegram asked for. */
export type QueueHold = HoldReason | "telegram" | "offline";

/** What the screen says instead of "Backing up": the queue waits, or nothing gets through. */
export const waitReason = ({ holding, stuck }: Pick<EngineSnapshot, "holding" | "stuck">) =>
  holding ?? (stuck ? "stuck" : null);

/** The words for each reason except Telegram's, which also says when it ends. */
export const HOLD_TEXT = {
  wifi: "dock.waitWifi",
  charger: "dock.waitCharger",
  battery: "dock.waitBattery",
  offline: "dock.waitOffline",
  stuck: "dock.stuck",
} as const satisfies Record<Exclude<QueueHold, "telegram"> | "stuck", string>;

type Listener = () => void;

/** Files at once: 2, 3 with Premium, 1 for ten minutes after Telegram asked us to slow down. */
const CONCURRENCY = 2;
const CONCURRENCY_PREMIUM = 3;
const FLOOD_CALM_MS = 10 * 60_000;
/**
 * A wait Telegram asks for of this many seconds or more holds the whole queue:
 * no file fails for it and nothing calls Telegram until it is over. Shorter
 * waits are slept through by the file that got them.
 */
export const LONG_FLOOD_SECONDS = 600;

/**
 * When Telegram's hold ends, for the screen: a time, with the date when it is
 * most of a day away. Pure, for tests.
 */
export function resumeText(
  at: number | null,
  fmt: Pick<ReturnType<typeof formatter>, "date" | "dateTime">,
  now = Date.now(),
): string {
  if (at === null) return "…";
  return at - now > 20 * 60 * 60_000 ? fmt.dateTime(at) : fmt.date(at, { timeStyle: "short" });
}

/**
 * After a lost connection a file waits a little longer each time (30 s, 1 min,
 * 2 min … 15 min) and is tried again for as long as it takes. Pure, for tests.
 */
export function retryDelay(attempts: number): number {
  return Math.min(15 * 60_000, 30_000 * 2 ** Math.max(0, attempts - 1));
}

/** How often the place reached in a big upload is written down. */
const CHECKPOINT_EVERY_MS = 3000;

/**
 * What goes to Telegram for one part: the small file's bytes as read, or a
 * piece of the file (a phone's read into memory first, for Telegram's library),
 * encrypted for the vault.
 */
async function partBody(
  file: Blob,
  held: Uint8Array<ArrayBuffer> | null,
  part: PartPlan,
  vaultKey: CryptoKey | null,
): Promise<Blob | Uint8Array | ReadableStream<Uint8Array>> {
  if (held) {
    const bytes = held.subarray(part.start, part.end);
    return vaultKey ? encryptBlob(new Blob([bytes]), vaultKey) : bytes;
  }
  const cut = file.slice(part.start, part.end);
  const slice = vaultKey || cut.size <= RESUMABLE_FROM ? await inMemory(cut) : cut;
  return vaultKey ? encryptBlob(slice, vaultKey) : slice;
}

/** A file shared with the Android app or scanned there, opened again after a restart. */
function fromInbox(item: QueueItem): File | null {
  if (!item.inbox) return null;
  const file = openInbox(item.inbox);
  holdFile(item.id, file);
  return file;
}

/**
 * An iPhone hands the page a freshly converted copy each time a photo or video is
 * picked, so the bytes (and the hash) differ while it is the same picture. Same
 * name and size on screen, and the same length (video) or date taken (photo): the same media. Pure, for tests.
 */
export function sameMedia(
  a: Pick<FileEntry, "name" | "kind" | "width" | "height" | "duration" | "takenAt">,
  b: Pick<FileEntry, "name" | "kind" | "width" | "height" | "duration" | "takenAt">,
): boolean {
  if (a.kind !== b.kind || (a.kind !== "video" && a.kind !== "photo")) return false;
  if (a.name.toLowerCase() !== b.name.toLowerCase()) return false;
  if (!a.width || !a.height || a.width !== b.width || a.height !== b.height) return false;
  // A converted video may carry the time of conversion, so its length stands in for the date.
  if (a.kind === "video")
    return Boolean(a.duration && b.duration && Math.abs(a.duration - b.duration) <= 0.25);
  return a.takenAt !== null && b.takenAt !== null && Math.abs(a.takenAt - b.takenAt) <= 2000;
}

const MAX_ATTEMPTS = 6;
/** An upload that sends nothing for this long is cut and tried again (a phone that slept, a dead socket). */
export const STALL_MS = 120_000;
/** Without a byte sent for this long, the last speed is no longer true. */
export const SPEED_LIFE_MS = 10_000;
/** An item in work is touched this often; one untouched for STALE_MS was left by a closed or frozen tab. */
const HEARTBEAT_MS = 20_000;
const STALE_MS = 90_000;
/** Reading a file (fingerprint, details, folder topic) gets this long before it counts as stuck and is tried again. */
export const READ_PHASE_MS = 3 * 60_000;
/** The Android app hashes without saying how far it is: at worst this many bytes a second. */
const SLOWEST_HASH = 5 * 1024 * 1024;
/** Telegram calls outside the upload itself (making the folder topic) get this long. */
const CALL_TIMEOUT_MS = 60_000;

export interface VaultCipher {
  key: CryptoKey;
  encryptName: (name: string) => Promise<string>;
}

class UploadEngine {
  private listeners = new Set<Listener>();
  private snapshot: EngineSnapshot = {
    running: false,
    paused: false,
    active: [],
    speed: 0,
    lastError: null,
    sessionDone: 0,
    lastFinishedAt: null,
    stuck: false,
    holding: null,
    resumeAt: null,
  };
  private premium = false;
  private floodUntil = 0;
  /** Telegram asked for a long wait: nothing is sent until then. */
  private floodHoldUntil = 0;
  private floodTimer: ReturnType<typeof setTimeout> | undefined;
  /** Content (by quick fingerprint) being uploaded right now; another file with it waits, then reuses that copy. */
  private sending = new Map<string, Promise<void>>();
  private watching = false;
  private power: BatteryInfo | null = null;
  private controllers = new Map<string, AbortController>();
  private pumping = false;
  /** Folder sources the browser has no access to right now: their files wait, they don't fail. */
  private blocked = new Set<string>();
  /** A kick arrived while the queue was running: look again before stopping. */
  private again = false;
  private vault: () => VaultCipher | null = () => null;
  private wakeLock: { release: () => Promise<void> } | null = null;
  private speedSamples: { at: number; bytes: number }[] = [];
  private speedTimer: ReturnType<typeof setTimeout> | undefined;
  /** Sent to Telegram since the page opened. */
  sentBytes = 0;
  /** When Telegram last took something, or was given a new connection. */
  private aliveAt = 0;

  subscribe = (fn: Listener) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = () => this.snapshot;

  private set(patch: Partial<EngineSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const fn of this.listeners) fn();
  }

  /** Where vault uploads get their key (the vault feature, while unlocked). */
  setVaultProvider(provider: () => VaultCipher | null) {
    this.vault = provider;
  }

  /** Starts (or continues) working through the queue. */
  kick() {
    if (!this.snapshot.paused && uploadsPaused()) this.halt();
    if (this.snapshot.paused) return;
    if (this.pumping) {
      this.again = true;
      return;
    }
    void this.pump();
  }

  /** The person's pause: it lasts on this device until they resume. */
  pause() {
    setUploadsPaused(true);
    this.halt();
  }

  resume() {
    setUploadsPaused(false);
    this.set({ paused: false, lastError: null });
    this.kick();
  }

  /** Paused or resumed in another tab: this one does the same. */
  followPause() {
    if (uploadsPaused()) this.halt();
    else if (this.snapshot.paused) this.resume();
  }

  private halt() {
    this.set({ paused: true });
    this.stopActive("Paused");
  }

  /** Cuts what is being sent now; it goes back to the queue and later carries on from where it was. */
  private stopActive(why: string) {
    for (const c of this.controllers.values()) c.abort(new DOMException(why, "AbortError"));
  }

  /**
   * The network, the charger, the battery or a setting changed: a file already on
   * its way stops too when uploads should wait (a big video would otherwise go
   * on over mobile data), and the queue starts again when they may go on.
   */
  checkHold() {
    const hold = this.currentHold();
    if (hold === "wifi" || hold === "charger" || hold === "battery") this.stopActive("Waiting");
    else this.kick();
  }

  async cancel(id: string) {
    this.controllers.get(id)?.abort(new DOMException("Cancelled", "AbortError"));
    const item = await libraryDb().queue.get(id);
    await libraryDb().queue.delete(id);
    releaseFile(id);
    if (item?.inbox) void dropInbox([item.inbox.doc]).catch(() => undefined);
    dropPieces(item?.resume);
  }

  /** The internet is back: files waiting after a lost connection are tried now. */
  async retryNow() {
    await libraryDb()
      .queue.where("state")
      .equals("queued")
      .filter((q) => q.retryAt !== undefined)
      .modify({ retryAt: undefined });
    this.kick();
  }

  /** Folder access is back: its waiting files go on. */
  unblock(sourceId: string) {
    this.blocked.delete(sourceId);
    this.kick();
  }

  async retryFailed() {
    const db = libraryDb();
    await db.queue
      .where("state")
      .equals("failed")
      .modify({ state: "queued", attempts: 0, error: null, retryAt: undefined });
    this.kick();
  }

  /** Empties the whole queue: what's uploading stops, nothing waits any more. Backed-up files stay. */
  async clearQueue() {
    for (const controller of this.controllers.values())
      controller.abort(new DOMException("Cancelled", "AbortError"));
    const db = libraryDb();
    const items = await db.queue.toArray();
    await db.queue.clear();
    for (const item of items) {
      releaseFile(item.id);
      dropPieces(item.resume);
    }
    void dropInbox(items.flatMap((item) => (item.inbox ? [item.inbox.doc] : []))).catch(() => undefined);
    this.blocked.clear();
  }

  async clearFinished() {
    const db = libraryDb();
    await db.queue.where("state").anyOf("done", "skipped").delete();
  }

  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    this.set({ running: true });
    await this.holdWakeLock();
    const doneBefore = this.snapshot.sessionDone;
    try {
      const db = libraryDb();
      this.premium = (await getMeta<boolean>(META.premium)) ?? false;
      await this.watchDevice();
      // Items left in work by a closed or frozen tab go back to the queue. Another
      // open tab may be working too; its items stay touched (heartbeat) and keep theirs.
      const now = Date.now();
      await db.queue
        .where("state")
        .anyOf("reading", "uploading", "paused")
        .filter((q) => q.state === "paused" || now - q.updatedAt > STALE_MS)
        .modify({ state: "queued" });
      // Files that failed for want of folder access (older versions) wait instead.
      await db.queue
        .where("state")
        .equals("failed")
        .filter((q) => q.error === "permission")
        .modify({ state: "queued", attempts: 0 });
      // A folder whose access came back (picked again, or allowed) carries on.
      for (const id of [...this.blocked]) {
        if ((await folderPermission(id).catch(() => "prompt")) === "granted") this.blocked.delete(id);
      }
      do {
        // Files added while the last worker was finishing are picked up here, not left waiting.
        this.again = false;
        const workers = Array.from({ length: CONCURRENCY_PREMIUM }, (_, slot) => this.worker(slot));
        await Promise.all(workers);
      } while (this.again && !this.snapshot.paused);
    } catch (error) {
      console.error("Upload queue stopped:", error);
    } finally {
      this.pumping = false;
      this.set({ running: false, active: [], speed: 0 });
      await this.releaseWakeLock();
      await this.notifyDone(this.snapshot.sessionDone - doneBefore);
    }
  }

  /** How many files may upload at once right now. */
  private allowed(): number {
    if (Date.now() < this.floodUntil) return 1;
    return this.premium ? CONCURRENCY_PREMIUM : CONCURRENCY;
  }

  /** Telegram's long wait, Wi-Fi only, low battery (Settings → Backup): why to wait now, if at all. */
  private currentHold(): QueueHold | null {
    if (Date.now() < this.floodHoldUntil) return "telegram";
    if (typeof navigator !== "undefined" && navigator.onLine === false) return "offline";
    return holdReason(uploadPrefs(), connectionType(), this.power);
  }

  /**
   * Telegram asked for a long wait: every file waits in the queue (none fails),
   * nothing calls Telegram, and the queue carries on by itself afterwards, one
   * file at a time for a while.
   */
  private holdForFlood(until: number) {
    if (until <= this.floodHoldUntil) return;
    this.floodHoldUntil = until;
    this.floodUntil = until + FLOOD_CALM_MS;
    this.set({ holding: "telegram", resumeAt: until, lastError: null });
    clearTimeout(this.floodTimer);
    this.floodTimer = setTimeout(() => this.kick(), Math.max(0, until - Date.now()));
  }

  /**
   * One upload per content at a time. A copy of a file that is being sent right
   * now (the same picture in two folders) waits for it, then finds it in the
   * library and reuses its Telegram copy instead of sending it again.
   */
  private async claimContent(quick: string, signal: AbortSignal): Promise<() => void> {
    for (let busy = this.sending.get(quick); busy; busy = this.sending.get(quick))
      await raceAbort(busy, signal);
    let done = () => undefined as void;
    const promise = new Promise<void>((resolve) => {
      done = resolve;
    });
    this.sending.set(quick, promise);
    return () => {
      if (this.sending.get(quick) === promise) this.sending.delete(quick);
      done();
    };
  }

  /** Throws while Telegram holds the queue, so no call is made during the wait. */
  private checkFloodHold() {
    if (Date.now() < this.floodHoldUntil) throw new FloodHoldError(this.floodHoldUntil);
  }

  /** Looks again at whether to wait when the network, the power or a setting changes. */
  private async watchDevice() {
    if (this.watching || typeof navigator === "undefined") return;
    this.watching = true;
    onConnectionChange(() => this.checkHold());
    if (typeof window !== "undefined") onUploadPrefsChange(() => this.checkHold());
    if (typeof document !== "undefined")
      document.addEventListener("visibilitychange", () => {
        // The browser drops the screen lock whenever the page is hidden.
        if (document.visibilityState === "visible" && this.pumping) void this.holdWakeLock();
      });
    this.power = await battery();
    this.power?.addEventListener("chargingchange", () => this.checkHold());
    this.power?.addEventListener("levelchange", () => {
      if (this.snapshot.holding === "battery" || this.controllers.size > 0) this.checkHold();
    });
  }

  /** A notification when a backup finishes while Shinduk is in the background (if switched on). */
  private async notifyDone(count: number) {
    if (count <= 0 || !uploadPrefs().notify || typeof document === "undefined" || !document.hidden) return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const pending = await libraryDb()
      .queue.where("state")
      .anyOf("queued", "reading", "uploading")
      .count()
      .catch(() => 1);
    if (pending > 0) return;
    const registration = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
    const title = "Shinduk";
    const body = doneText(count);
    if (registration)
      await registration.showNotification(title, { body, icon: "/icons/icon-192.png", tag: "backup-done" });
    else new Notification(title, { body, tag: "backup-done" });
  }

  private async worker(slot: number): Promise<void> {
    const db = libraryDb();
    for (;;) {
      if (this.snapshot.paused || slot >= this.allowed()) return;
      const hold = this.currentHold();
      if (hold !== this.snapshot.holding)
        this.set({ holding: hold, resumeAt: hold === "telegram" ? this.floodHoldUntil : null });
      if (hold) return;
      const next = await db.transaction("rw", db.queue, async () => {
        // Left in work by a page that froze or closed while this one was running (its heartbeat stopped).
        const now = Date.now();
        await db.queue
          .where("state")
          .anyOf("reading", "uploading")
          .filter((q) => !this.controllers.has(q.id) && now - q.updatedAt > STALE_MS)
          .modify({ state: "queued" });
        const item = await nextQueued(
          db.queue,
          (q) => !this.blocked.has(q.sourceId) && (q.retryAt ?? 0) <= now,
        );
        if (item) await db.queue.update(item.id, { state: "reading", updatedAt: Date.now() });
        return item;
      });
      if (!next) return;
      // One bad item never stops the queue for the rest.
      await this.process(next).catch((error: unknown) => console.error("Upload failed:", error));
    }
  }

  private trackActive(id: string, patch: Partial<ActiveUpload> | null) {
    const others = this.snapshot.active.filter((a) => a.id !== id);
    if (!patch) {
      this.set({ active: others });
      return;
    }
    const current = this.snapshot.active.find((a) => a.id === id);
    const merged = {
      ...(current ?? { id, name: "", size: 0, done: 0, phase: "reading", speed: 0 }),
      ...patch,
    } as ActiveUpload;
    this.set({ active: [...others, merged] });
  }

  private sampleSpeed(bytes: number) {
    this.sentBytes += bytes;
    const now = performance.now();
    this.speedSamples.push({ at: now, bytes });
    this.speedSamples = this.speedSamples.filter((s) => now - s.at < 5000);
    const total = this.speedSamples.reduce((n, s) => n + s.bytes, 0);
    const first = this.speedSamples[0];
    const span = first ? Math.max(1, now - first.at) / 1000 : 1;
    this.set({ speed: total / span });
    clearTimeout(this.speedTimer);
    this.speedTimer = setTimeout(() => this.set({ speed: 0 }), SPEED_LIFE_MS);
    this.gotThrough();
  }

  private gotThrough() {
    this.aliveAt = Date.now();
    if (this.snapshot.stuck) this.set({ stuck: false });
  }

  /**
   * An upload sent nothing for STALL_MS. When no other one got through either,
   * the connection itself is dead: Telegram gets a new one, once per STALL_MS.
   */
  private noProgress() {
    // A little less than STALL_MS: its timer started just before the last sign of life was noted.
    if (Date.now() - this.aliveAt < STALL_MS - 5000) return;
    this.aliveAt = Date.now();
    this.set({ stuck: true });
    if (typeof navigator === "undefined" || navigator.onLine !== false) telegram().reconnect();
  }

  private async process(item: QueueItem) {
    const db = libraryDb();
    const controller = new AbortController();
    this.controllers.set(item.id, controller);
    const { signal } = controller;
    this.trackActive(item.id, { name: item.name, size: item.size, done: 0, phase: "reading" });
    const heartbeat = setInterval(() => {
      void db.queue.update(item.id, { updatedAt: Date.now() }).catch(() => undefined);
    }, HEARTBEAT_MS);
    // A read that never answers (a phone's stored copy, a frozen worker) must not hold the item forever.
    let readTimer: ReturnType<typeof setTimeout> | undefined;
    const giveTime = (ms = READ_PHASE_MS) => {
      clearTimeout(readTimer);
      readTimer = setTimeout(() => controller.abort(new ReadStallError()), ms);
    };
    giveTime();
    // A big file on a slow disk takes long: only silence counts as stuck.
    const wholeHash = (from: File) => step(hashOffThread(from, { signal, onProgress: () => giveTime() }));
    const step = <T>(promise: Promise<T>) => raceAbort(promise, signal);
    let releaseContent: (() => void) | undefined;
    try {
      const source = await db.sources.get(item.sourceId);
      if (!source) throw new Error("source-missing");
      // The file picked in this session first: on iPhone the copy kept in browser storage can stop answering.
      const file =
        heldFile(item.id) ??
        item.blob ??
        fromInbox(item) ??
        (source.kind === "folder" ? await fileFromSource(item.sourceId, item.path) : null);
      // A big phone pick lives in memory only: after the app closed it must be picked again.
      if (!file && source.kind === "folder" && (await folderPermission(item.sourceId)) !== "granted")
        throw new Error("permission");
      if (!file) throw new Error(source.kind === "folder" ? "file-missing" : "repick");

      const quick = await step(quickFingerprint(file));
      if (source.kind !== "vault") {
        // Waiting for another copy to finish uploading is not a stuck read.
        clearTimeout(readTimer);
        releaseContent = await this.claimContent(quick, signal);
        giveTime();
      }
      this.checkFloodHold();

      const premium = (await getMeta<boolean>(META.premium)) ?? false;
      const kept = withoutLapsed(item.resume);
      const sameAsKept = kept?.hash === null && kept.quick === quick && kept.modified === file.lastModified;
      // Null: nothing in the library can be the same, so the hash is made while sending.
      let hash: string | null;
      let running: RunningHash | null = null;
      /**
       * A small file read once: these bytes are hashed and sent, so both are the
       * same even if the file changes meanwhile. Kept as bytes, not as a new Blob:
       * the browser holds a Blob's bytes outside the page (in Electron, the main
       * process), where nothing frees them until the page's garbage collector
       * happens to run, and hundreds of photos piled up there.
       */
      let held: Uint8Array<ArrayBuffer> | null = null;
      if (file instanceof AndroidFile) {
        // The phone hashes by itself, fast, and no bytes travel to the page for it.
        giveTime(Math.max(READ_PHASE_MS, (file.size / SLOWEST_HASH) * 1000));
        hash = await wholeHash(file);
        giveTime();
      } else if (file.size <= RESUMABLE_FROM) {
        const bytes = (await step(readBytes(file, 0))) as Uint8Array<ArrayBuffer>;
        if (bytes.byteLength !== file.size) throw new Error("file-changed");
        held = bytes;
        hash = await step(bytesHash(bytes));
      } else if (source.kind === "vault") {
        // Never matched with anything, and its fingerprint is kept nowhere.
        hash = null;
      } else {
        const whileSending =
          !kept?.hash &&
          // The first pieces of a split file carry the hash too, long before the last one is read.
          planParts(file.size, (sameAsKept ? kept.limit : null) ?? maxPartSize(premium)).length === 1 &&
          !(sameAsKept && kept.open && !kept.hashed) &&
          !(await maybeKnown(file.size, quick));
        if (whileSending) running = await step(runningHash(sameAsKept ? kept.hashed : undefined));
        hash = running ? null : await wholeHash(file);
      }
      signal.throwIfAborted();
      const sameContent = (f: FileEntry | undefined) => hash !== null && f?.hash === hash;
      // Found missing on Telegram by a backup check: being in the library doesn't count for these.
      const lost = new Set(await lostIds());
      const safe = (f: FileEntry | undefined) => f !== undefined && !lost.has(f.id);

      // Same path, same content: nothing to do.
      // A PC folder is matched by where its files are on the disk (a moved file keeps that in originPath).
      const atPath = (path: string) =>
        source.kind === "folder"
          ? fileAtDiskPath(item.sourceId, path)
          : db.files
              .where("[sourceId+path]")
              .equals([item.sourceId, path])
              .filter((f) => !f.trashedAt)
              .first();
      let path = item.path;
      let samePath = await atPath(path);
      if (samePath && sameContent(samePath) && safe(samePath)) {
        // Only its date on the disk changed: remember that, or every scan would read the whole file again.
        if (source.kind === "folder")
          await db.files.update(samePath.id, { modifiedAt: item.lastModified, size: file.size });
        await db.queue.update(item.id, { state: "skipped", skipReason: "unchanged", updatedAt: Date.now() });
        releaseFile(item.id);
        return;
      }
      // In a folder, a new file at the same path is a new version of it. Phone picks
      // often reuse names (image.jpg) for different photos: keep both.
      if (samePath && source.kind !== "folder" && !sameContent(samePath)) {
        for (let n = 2; samePath; n += 1) {
          path = numberedPath(item.path, n);
          samePath = await atPath(path);
          if (sameContent(samePath)) break;
        }
        if (samePath && safe(samePath)) {
          await db.queue.update(item.id, {
            state: "skipped",
            skipReason: "unchanged",
            updatedAt: Date.now(),
          });
          releaseFile(item.id);
          return;
        }
      }

      // Renamed or moved on the PC: the file it was follows, instead of a second one beside it.
      if (source.kind === "folder" && !samePath && hash !== null) {
        const was = await movedOnDisk(item.sourceId, path, hash, safe);
        if (was && (await this.withRetry(() => stillOnTelegram(was), signal))) {
          await followOnDisk(was, path, item.lastModified);
          await db.queue.update(item.id, {
            state: "skipped",
            skipReason: "unchanged",
            fileId: was.id,
            blob: undefined,
            resume: undefined,
            updatedAt: Date.now(),
          });
          dropPieces(item.resume);
          releaseFile(item.id);
          await markDirty();
          return;
        }
        giveTime();
      }

      // In a PC folder: a new version stays where its file was moved to; a new file never takes a moved file's place.
      const placed = source.kind === "folder" ? await placeDiskFile(item.sourceId, path, samePath) : { path };
      path = placed.path;
      const origin = placed.originPath ? { originPath: placed.originPath } : {};
      const kind = kindOf(item.name, file.type);
      const mime = mimeOf(item.name, file.type);
      const now = Date.now();
      // Cut half-way last time: the same content carries on, anything else starts again.
      let resume =
        source.kind !== "vault" && kept && (kept.hash === null ? sameAsKept : kept.hash === hash)
          ? { ...kept, hash }
          : undefined;
      const stale = resume ? undefined : kept;
      const id = resume?.id ?? crypto.randomUUID();

      // Same content elsewhere in the library: reuse its Telegram copy instead of uploading again.
      const findTwin = () =>
        source.kind === "vault" || hash === null
          ? undefined
          : db.files
              .where("hash")
              .equals(hash)
              .filter((f) => !f.vault && !f.trashedAt && safe(f))
              .first();
      let twin = await findTwin();
      for (let there = false; twin && !there;) {
        const candidate = twin;
        there = await this.withRetry(() => stillOnTelegram(candidate), signal);
        giveTime();
        if (there) break;
        lost.add(candidate.id);
        twin = await findTwin();
      }
      /** Lost files with this content: they get the new copy too. */
      const lostTwins = async (content: string) =>
        lost.size && source.kind !== "vault"
          ? (await db.files.where("hash").equals(content).toArray()).filter(
              (f) => lost.has(f.id) && !f.vault && !f.trashedAt,
            )
          : [];
      if (twin && samePath && sameContent(samePath)) {
        // Lost here, but there is another copy of the same thing.
        await replaceLost([samePath], { ...copyOf(twin), uploadedAt: now });
        await db.queue.update(item.id, {
          state: "skipped",
          skipReason: "duplicate",
          blob: undefined,
          resume: undefined,
          updatedAt: now,
        });
        dropPieces(item.resume);
        releaseFile(item.id);
        return;
      }
      if (twin) {
        await db.files.add({
          ...twin,
          id,
          sourceId: item.sourceId,
          path,
          // Set or cleared: never the twin's own.
          originPath: placed.originPath,
          name: placed.originPath ? baseName(path) : item.name,
          modifiedAt: item.lastModified,
          date: effectiveDate({ takenAt: twin.takenAt, modifiedAt: item.lastModified }),
          uploadedAt: now,
          favorite: false,
          trashedAt: null,
          ...(item.text ? { text: item.text, textAt: now } : {}),
        });
        if (samePath) await newVersion(samePath, id, now);
        await db.queue.update(item.id, {
          state: "skipped",
          skipReason: "duplicate",
          fileId: id,
          blob: undefined,
          resume: undefined,
          updatedAt: now,
        });
        dropPieces(item.resume);
        releaseFile(item.id);
        await markDirty();
        return;
      }

      const info = await step(readMediaInfo(file, item.name, kind));
      signal.throwIfAborted();

      // Picked again on a phone: a new copy of something already backed up.
      if (source.kind === "device") {
        const facts = { ...info, name: item.name, kind };
        // The same picture has the same name (sameMedia), so only those are compared.
        const named = await db.files.where("name").equalsIgnoreCase(item.name).toArray();
        const again = named.find(
          (f) => f.sourceId === item.sourceId && !f.trashedAt && !f.vault && safe(f) && sameMedia(facts, f),
        );
        if (again) {
          await db.queue.update(item.id, {
            state: "skipped",
            skipReason: "duplicate",
            fileId: again.id,
            blob: undefined,
            updatedAt: Date.now(),
          });
          releaseFile(item.id);
          return;
        }
      }
      const chatId = (await getMeta<number>(META.libraryChatId)) ?? null;
      if (!chatId) throw new Error("library-missing");
      const topicId = await step(withTimeout(ensureSourceTopic(source), CALL_TIMEOUT_MS));

      const vault = source.kind === "vault" ? this.vault() : null;
      if (source.kind === "vault" && !vault) throw new Error("vault-locked");

      const limit = resume?.limit ?? (vault ? maxPartSize(premium) - 64 * 1024 : maxPartSize(premium));
      const plain = planParts(file.size, limit);
      dropPieces(stale);
      // Vault files are encrypted afresh each time, so they can't carry on half-way.
      if (!vault) resume ??= { hash, quick, modified: file.lastModified, id, limit, parts: [] };
      const parts: RemotePart[] = [...(resume?.parts ?? [])];
      let uploadedBefore = parts.reduce((n, p) => n + p.size, 0);
      clearTimeout(readTimer);
      await db.queue.update(item.id, { state: "uploading", resume, updatedAt: Date.now() });
      this.trackActive(item.id, { phase: "uploading" });

      const displayDate = new Intl.DateTimeFormat("en-GB", {
        dateStyle: "medium",
        timeZone: "Asia/Dhaka",
      }).format(effectiveDate({ takenAt: info.takenAt, modifiedAt: item.lastModified }));
      const size = file.size;
      const contentHash = () => hash ?? running?.end(size) ?? "";
      const storedName = vault ? await vault.encryptName(path) : path;
      // Now, not at the end: the vault may lock itself while a long upload runs.
      const shownName = vault
        ? await vault.encryptName(item.name)
        : placed.originPath
          ? baseName(path)
          : item.name;

      for (const part of plain.slice(parts.length)) {
        const body = await partBody(file, held, part, vault?.key ?? null);
        const sentSize = vault ? encryptedSize(part.size) : part.size;
        const fileName = vault ? `${id}.${String(part.index + 1)}.shk` : partFileName(item.name, part);
        const caption = () =>
          buildCaption(
            {
              id,
              src: item.sourceId,
              p: storedName,
              s: size,
              m: item.lastModified,
              ...(info.takenAt ? { t: info.takenAt } : {}),
              // Vault captions carry no content hash: it would let anyone confirm a known file.
              ...(vault ? {} : { h: contentHash() }),
              ...(part.count > 1 ? { pi: part.index, pc: part.count } : {}),
              ...(vault ? { e: 1 as const } : {}),
            },
            displayDate,
          );
        let lastReported: number | null = null;
        let open = resume?.open ?? null;
        let savedAt = 0;
        const keep = (checkpoint: UploadCheckpoint) => {
          open = checkpoint;
          if (!resume || Date.now() - savedAt < CHECKPOINT_EVERY_MS) return;
          savedAt = Date.now();
          resume = { ...resume, open: checkpoint, hashed: running?.state() };
          void db.queue.update(item.id, { resume }).catch(() => undefined);
        };
        const doc = await this.withRetry((attemptSignal, alive) => {
          // So slow that its first parts are gone by now: the same big piece would start again for ever.
          if (open && checkpointLapsed(open)) return Promise.reject(new UploadExpiredError());
          return telegram().sendDocument({
            chatId,
            topicId,
            file: body,
            fileName,
            fileSize: sentSize,
            mime: vault ? "application/octet-stream" : mime,
            caption,
            ...(part.index === 0 && info.thumb && !vault ? { thumb: info.thumb } : {}),
            signal: attemptSignal,
            ...(vault ? {} : { resume: { from: open, save: keep, read: running?.add } }),
            onProgress: (sent) => {
              alive();
              // The first report of an upload that carries on is what was there already, not speed.
              const delta = lastReported === null ? (open ? 0 : sent) : sent - lastReported;
              lastReported = sent;
              if (delta > 0) this.sampleSpeed(delta);
              this.trackActive(item.id, { done: uploadedBefore + Math.min(sent, sentSize) });
            },
          });
        }, signal);
        parts.push({ chatId, messageId: doc.messageId, size: sentSize });
        uploadedBefore += sentSize;
        // Its hash is known by now, whichever way it was made.
        if (resume)
          resume = { ...resume, hash: contentHash(), parts: [...parts], open: undefined, hashed: undefined };
        await db.queue.update(item.id, { uploaded: uploadedBefore, resume, updatedAt: Date.now() });
      }

      const entry: FileEntry = {
        id,
        sourceId: item.sourceId,
        path: storedName,
        ...origin,
        name: shownName,
        size,
        mime,
        kind,
        modifiedAt: item.lastModified,
        takenAt: info.takenAt,
        date: effectiveDate({ takenAt: info.takenAt, modifiedAt: item.lastModified }),
        // The index is not encrypted: a vault file's fingerprint would let anyone confirm a known file.
        hash: vault ? null : contentHash(),
        quick: vault ? "" : quick,
        parts,
        vault: Boolean(vault),
        uploadedAt: Date.now(),
        trashedAt: null,
        favorite: false,
        ...(info.width ? { width: info.width } : {}),
        ...(info.height ? { height: info.height } : {}),
        ...(info.duration ? { duration: info.duration } : {}),
        // Vault files keep nothing readable, not even a colour.
        ...(info.tint && !vault ? { tint: info.tint } : {}),
        ...(item.text && !vault ? { text: item.text, textAt: Date.now() } : {}),
      };
      // Those first whose messages carry this id: the file at this very place, if it was lost.
      const twins = (await lostTwins(entry.hash ?? "")).sort(
        (a, b) => Number(b.id === samePath?.id) - Number(a.id === samePath?.id),
      );
      const mended = samePath !== undefined && twins[0]?.id === samePath.id;
      const tables = [
        db.files,
        db.queue,
        db.thumbs,
        db.albums,
        db.albumItems,
        db.faces,
        db.faceScans,
        db.meta,
      ];
      await db.transaction("rw", tables, async () => {
        // Cancelled at the last moment: its pieces go, so no file may point at them.
        if (!(await db.queue.get(item.id))) {
          setTimeout(() => dropPieces({ parts }));
          throw new DOMException("Cancelled", "AbortError");
        }
        await replaceLost(twins, copyOf(entry), mended ? id : undefined);
        if (!mended) await db.files.add(entry);
        if (samePath && !mended) {
          await newVersion(samePath, id, Date.now());
        }
        // Vault files keep no readable thumbnail on the device.
        if (info.thumb && !vault) await db.thumbs.put({ fileId: id, blob: info.thumb, at: Date.now() });
        await db.queue.update(item.id, {
          state: "done",
          fileId: id,
          uploaded: uploadedBefore,
          updatedAt: Date.now(),
          blob: undefined,
          // These pieces belong to a file now.
          resume: undefined,
          error: null,
        });
      });
      if (info.light && !vault && !entry.light) await keepLight(id, info.light).catch(() => undefined);
      releaseFile(item.id);
      await markDirty();
      if (source.kind === "device") await setMeta(META.lastPhoneBackupAt, Date.now());
      this.gotThrough();
      this.set({ sessionDone: this.snapshot.sessionDone + 1, lastFinishedAt: Date.now() });
    } catch (error) {
      // Stuck while reading counts as a failed try, not a pause: it is retried, then fails for good.
      const aborted = signal.aborted && !(signal.reason instanceof ReadStallError);
      const message = signal.reason instanceof ReadStallError ? "stalled" : errorText(error);
      const floodWait = signal.aborted ? null : floodSeconds(error);
      const holdUntil =
        error instanceof FloodHoldError
          ? error.until
          : floodWait === null
            ? null
            : Date.now() + floodWait * 1000 + 1000;
      if (holdUntil !== null) {
        // Telegram asked everyone to wait (also outside an upload, e.g. making the folder topic): not this file's fault.
        this.holdForFlood(holdUntil);
        await db.queue.update(item.id, { state: "queued", updatedAt: Date.now() });
      } else if (message === "permission") {
        // No folder access now (Android forgets it when the app closes): wait for it, don't fail.
        this.blocked.add(item.sourceId);
        await db.queue.update(item.id, { state: "queued", error: "permission", updatedAt: Date.now() });
        this.set({ lastError: message });
      } else if (error instanceof UploadExpiredError) {
        // Telegram dropped the half-sent piece. Smaller pieces from now on: each finished one stays for good.
        const kept = (await db.queue.get(item.id))?.resume;
        await db.queue.update(item.id, {
          state: "queued",
          resume: kept && {
            ...kept,
            open: undefined,
            hashed: undefined,
            ...(kept.parts.length === 0 ? { limit: Math.min(kept.limit, SAFE_PIECE) } : {}),
          },
          updatedAt: Date.now(),
        });
      } else if (!aborted && (error instanceof StalledError || isTransient(error))) {
        // The connection, not the file: never "failed", tried again by itself for as long as it takes.
        const attempts = item.attempts + 1;
        await db.queue.update(item.id, {
          state: "queued",
          attempts,
          error: "network",
          retryAt: Date.now() + retryDelay(attempts),
          updatedAt: Date.now(),
        });
        this.set({ lastError: message });
      } else if (aborted) {
        const exists = await db.queue.get(item.id);
        if (exists)
          await db.queue.update(item.id, {
            state: this.snapshot.paused ? "paused" : "queued",
            updatedAt: Date.now(),
          });
      } else if (TOPIC_GONE.test(message) && (await repairTopics().catch(() => false))) {
        // Someone deleted this folder's topic in Telegram: the next try makes a new one.
        await db.queue.update(item.id, { state: "queued", updatedAt: Date.now() });
      } else {
        const attempts = item.attempts + 1;
        const fatal = ["file-missing", "source-missing", "vault-locked", "repick", "unreadable"].includes(
          message,
        );
        await db.queue.update(item.id, {
          state: fatal || attempts >= MAX_ATTEMPTS ? "failed" : "queued",
          attempts,
          error: message,
          updatedAt: Date.now(),
        });
        this.set({ lastError: message });
        if (attempts >= MAX_ATTEMPTS || fatal) {
          const inVault = (await db.sources.get(item.sourceId))?.kind === "vault";
          await logActivity({ kind: "error", text: `upload.failed:${inVault ? "🔐" : item.name}` });
        }
        // Not the person's pause: signing in again starts the queue by itself.
        if (message === "auth") this.halt();
      }
    } finally {
      releaseContent?.();
      clearTimeout(readTimer);
      clearInterval(heartbeat);
      this.controllers.delete(item.id);
      this.trackActive(item.id, null);
    }
  }

  /**
   * Runs one Telegram upload, retrying flood waits and network trouble. Each
   * attempt has its own signal: if it reports no progress for STALL_MS (the
   * phone slept, the socket died) it is cut and tried again.
   */
  private async withRetry<T>(
    fn: (signal: AbortSignal, alive: () => void) => Promise<T>,
    signal: AbortSignal,
  ): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      this.checkFloodHold();
      const attemptController = new AbortController();
      const forward = () => attemptController.abort(signal.reason);
      signal.addEventListener("abort", forward, { once: true });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const alive = () => {
        clearTimeout(timer);
        timer = setTimeout(() => attemptController.abort(new StalledError()), STALL_MS);
      };
      alive();
      try {
        return await raceAbort(fn(attemptController.signal, alive), attemptController.signal);
      } catch (error) {
        if (signal.aborted) throw error;
        const stalled = attemptController.signal.reason instanceof StalledError;
        if (stalled) this.noProgress();
        const wait = stalled ? null : floodSeconds(error);
        if (wait !== null && wait >= LONG_FLOOD_SECONDS)
          throw new FloodHoldError(Date.now() + wait * 1000 + 1000);
        if (wait !== null) {
          this.floodUntil = Date.now() + FLOOD_CALM_MS;
          this.set({ lastError: `flood:${String(wait)}` });
          clearTimeout(timer);
          await sleep(wait * 1000 + 500, signal);
          continue;
        }
        if (attempt >= 3 || !(stalled || isTransient(error))) throw stalled ? new StalledError() : error;
        clearTimeout(timer);
        await sleep(2000 * 2 ** attempt, signal);
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", forward);
      }
    }
  }

  private async holdWakeLock() {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> };
      };
      this.wakeLock = (await nav.wakeLock?.request("screen")) ?? null;
    } catch {
      this.wakeLock = null;
    }
  }

  private async releaseWakeLock() {
    await this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = null;
  }
}

/** Telegram's answers when a topic (or the group) a file goes to is not there any more. */
const TOPIC_GONE = /TOPIC|THREAD|REPLY_|MSG_ID_INVALID|MESSAGE_ID_INVALID/i;

/**
 * What was kept of a half-finished upload, without a piece that is too old to
 * carry on. When not even one piece got through, smaller ones are sent from now on.
 */
function withoutLapsed(kept: UploadResume | undefined): UploadResume | undefined {
  if (!kept?.open || !checkpointLapsed(kept.open)) return kept;
  return {
    ...kept,
    open: undefined,
    hashed: undefined,
    ...(kept.parts.length === 0 ? { limit: Math.min(kept.limit, SAFE_PIECE) } : {}),
  };
}

const copyOf = ({ size, hash, quick, parts, uploadedAt }: FileEntry): NewCopy => ({
  size,
  hash,
  quick,
  parts,
  uploadedAt,
});

/** Telegram holds the whole queue until `until` (ms). */
class FloodHoldError extends Error {
  constructor(readonly until: number) {
    super("flood-hold");
    this.name = "FloodHoldError";
  }
}

class ReadStallError extends Error {
  constructor() {
    super("stalled");
    this.name = "ReadStallError";
  }
}

class StalledError extends Error {
  constructor() {
    super("stalled");
    this.name = "StalledError";
  }
}

/**
 * May the library have this content already? The same content always has the
 * same quick fingerprint; entries rebuilt from captions don't know theirs.
 */
async function maybeKnown(size: number, quick: string): Promise<boolean> {
  const { files } = libraryDb();
  return Boolean(
    (await files.where("quick").equals(quick).first()) ??
    (await files
      .where("size")
      .equals(size)
      .filter((f) => !f.quick)
      .first()),
  );
}

/** Settles with the promise, or rejects as soon as the signal aborts (a call that never answers). */
function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError");
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), ms);
  return raceAbort(promise, controller.signal).finally(() => clearTimeout(timer));
}

/** The notification text, in the page's language. */
function doneText(count: number): string {
  const locale =
    (typeof document !== "undefined" && document.documentElement.lang) || site.i18n.defaultLocale;
  return translator(locale)("upload.notifyDone", { count: formatter(locale).number(count) });
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

function floodSeconds(error: unknown): number | null {
  if (error instanceof TgAuthError && error.code === "FLOOD") return error.waitSeconds ?? 60;
  const text = error instanceof Error ? error.message : String(error);
  const m = /FLOOD_(?:PREMIUM_)?WAIT_(\d+)/.exec(text);
  return m?.[1] ? Number(m[1]) : null;
}

function isTransient(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /timeout|network|websocket|connection|closed|reset|ECONN|5\d\d|INTERNAL|RPC_CALL_FAIL|Failed to fetch/i.test(
    text,
  );
}

function errorText(error: unknown): string {
  if (error instanceof TgAuthError) return error.code === "NOT_CONFIGURED" ? "not-configured" : "auth";
  if (error instanceof Error) {
    if (/AUTH_KEY_UNREGISTERED|SESSION_REVOKED|USER_DEACTIVATED/.test(error.message)) return "auth";
    return error.message.slice(0, 200);
  }
  return String(error).slice(0, 200);
}

export const uploadEngine = new UploadEngine();

export type { Source };
