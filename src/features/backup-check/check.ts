import {
  getMeta,
  libraryDb,
  logActivity,
  lostOnTelegram,
  META,
  setLostIds,
  setMeta,
  syncFromOtherDevices,
} from "@/features/library";

/**
 * Looks whether every file in the library is still on Telegram: the messages
 * are asked for, 100 at a time; no file is downloaded. By itself once a week,
 * slowly and only while nothing uploads, and whenever the person asks.
 */

export interface CheckState {
  running: boolean;
  done: number;
  total: number;
}

/** What META.backupCheck keeps. */
export interface CheckRecord {
  /** The last whole look: when it ended and how many files it saw. */
  finished?: { at: number; files: number };
  /** A look that isn't done: it carries on after the app was closed. */
  open?: { after: string; done: number; lost: string[] };
}

export const CHECK_EVERY_MS = 7 * 86_400_000;
/** An automatic look rests this long between questions to Telegram; one the person waits for, much less. */
const REST_MS = { quiet: 2000, asked: 200 };
const BATCH = 100;
/** The automatic look is considered this often, and not right after the app opens. */
const CONSIDER_EVERY_MS = 5 * 60_000;

let state: CheckState = { running: false, done: 0, total: 0 };
const listeners = new Set<() => void>();
function set(next: CheckState) {
  state = next;
  for (const listener of listeners) listener();
}

export const backupCheck = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot: () => state,
};

export const checkRecord = async (): Promise<CheckRecord> =>
  (await getMeta<CheckRecord>(META.backupCheck)) ?? {};

/** Is it time for an automatic look? Pure, for tests. */
export function isDue(record: CheckRecord, now: number): boolean {
  return Boolean(record.open) || !record.finished || now - record.finished.at >= CHECK_EVERY_MS;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * One look through the library. Returns how many files are missing, or null
 * when it stopped before the end (`mayGoOn` said no, or another one runs).
 */
export async function checkBackup(
  options: { quiet?: boolean; mayGoOn?: () => boolean; restMs?: number } = {},
): Promise<number | null> {
  if (state.running) return null;
  const run = () => look(options).finally(() => set({ running: false, done: 0, total: 0 }));
  set({ running: true, done: 0, total: 0 });
  if (typeof navigator === "undefined" || !("locks" in navigator)) return run();
  // Another tab may be at it.
  return navigator.locks.request("shinduk-backup-check", { ifAvailable: true }, async (lock) => {
    if (lock) return run();
    set({ running: false, done: 0, total: 0 });
    return null;
  });
}

async function look({
  quiet = false,
  mayGoOn = () => true,
  restMs = quiet ? REST_MS.quiet : REST_MS.asked,
}: Parameters<typeof checkBackup>[0] & object): Promise<number | null> {
  const db = libraryDb();
  const record = await checkRecord();
  const total = await db.files.count();
  let { after, done, lost } = record.open ?? { after: "", done: 0, lost: [] as string[] };
  set({ running: true, done, total });
  for (;;) {
    const rows = await db.files.where(":id").above(after).limit(BATCH).toArray();
    const last = rows.at(-1);
    if (!last) break;
    if (!mayGoOn()) return null;
    const files = rows.filter((f) => !f.trashedAt && f.parts.length > 0);
    const found = await lostOnTelegram(files, () => sleep(restMs));
    after = last.id;
    done += files.length;
    lost = [...lost, ...found];
    await setMeta(META.backupCheck, { ...record, open: { after, done, lost } } satisfies CheckRecord);
    set({ running: true, done, total: Math.max(total, done) });
  }

  // Missing may only mean deleted on another device that hasn't been heard yet, and once is no proof.
  if (lost.length) await syncFromOtherDevices();
  const rows = await db.files.bulkGet(lost);
  const still = await lostOnTelegram(rows.filter((f) => f !== undefined && !f.trashedAt).filter((f) => !!f));
  await setLostIds(still);
  await setMeta(META.backupCheck, { finished: { at: Date.now(), files: done } } satisfies CheckRecord);
  if (still.size) await logActivity({ kind: "error", text: "check.lost", count: still.size });
  return still.size;
}

/** Looks by itself when it is time. `busy`: files are being uploaded, or Telegram asked for a pause. */
export function startBackupCheck(busy: () => boolean): () => void {
  let stopped = false;
  const mayGoOn = () => !stopped && !busy() && navigator.onLine;
  const consider = async () => {
    if (!mayGoOn() || !isDue(await checkRecord(), Date.now())) return;
    if ((await libraryDb().files.count()) > 0) await checkBackup({ quiet: true, mayGoOn });
  };
  const timer = setInterval(() => {
    consider().catch((error: unknown) => console.warn("Backup check:", error));
  }, CONSIDER_EVERY_MS);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
