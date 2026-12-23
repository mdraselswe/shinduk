import { features } from "@/config";
import { keepLight, lightCopy, previewMode, type FileEntry } from "@/features/library";
import { fileBlob } from "./file-io";
import { canKeep, isKept, isPhone, keepOpened, openedCopy } from "./opened-store";

/** Loading the photo to look at: from this device if it was opened before, and the next one ahead on Wi-Fi. */

const MiB = 1024 * 1024;
/** The next photo is fetched ahead only up to this size. */
export const AHEAD_LIMIT = 8 * MiB;

type Report = (done: number, total: number) => void;

/** May the next photo be fetched before it is asked for? Never on mobile data. Pure, for tests. */
export function mayFetchAhead(on: { type: string | undefined; saveData: boolean; phone: boolean }): boolean {
  if (on.saveData || on.type === "cellular") return false;
  // An iPhone doesn't say what it is connected to: it might be mobile data.
  return on.type !== undefined || !on.phone;
}

/** Makes a light copy of a photo that has none, on a computer that opened it anyway. */
type LightMaker = (entry: FileEntry, picture: Blob) => Promise<Blob | undefined>;
let lightMaker: LightMaker | null = null;
/** Set from outside: making pictures smaller is the uploader's (src/features/session/background.ts). */
export function setLightMaker(maker: LightMaker | null): void {
  lightMaker = maker;
}

async function makeLight(entry: FileEntry, picture: Blob): Promise<void> {
  if (entry.light || entry.vault || isPhone()) return;
  const blob = await lightMaker?.(entry, picture);
  if (blob) await keepLight(entry.id, blob);
}

/** The photo's light copy: from this device if it was opened before, else from Telegram. Null when it has none. */
export async function lightPicture(entry: FileEntry): Promise<Blob | null> {
  if (!features.media.lightCopy.enabled || entry.vault) return null;
  const kept = await openedCopy(entry, true);
  if (kept) return kept;
  const blob = await lightCopy(entry).catch(() => null);
  if (blob && entry.light) void keepOpened(entry, blob, true);
  return blob;
}

async function fetchPicture(entry: FileEntry, signal: AbortSignal, onProgress: Report): Promise<Blob> {
  let blob = await fileBlob(entry, { signal, onProgress });
  // A download that was stopped can end early without an error: never keep half a picture.
  signal.throwIfAborted();
  const whole = blob.size === entry.size;
  if (previewMode(entry.name, entry.mime) === "heic") {
    const { heicTo } = await import("heic-to");
    blob = await heicTo({ blob, type: "image/jpeg", quality: 0.9 });
  }
  if (whole) {
    void keepOpened(entry, blob);
    void makeLight(entry, blob).catch(() => undefined);
  }
  return blob;
}

/** The photo being fetched ahead, if any. */
let ahead: { id: string; controller: AbortController; job: Promise<Blob>; report: Report } | null = null;

export function stopAhead(): void {
  ahead?.controller.abort();
  ahead = null;
}

/** A photo to show: the copy on this device, the one already on its way, or a new download. */
export async function pictureBlob(
  entry: FileEntry,
  options: { signal: AbortSignal; onProgress: Report },
): Promise<Blob> {
  const { signal, onProgress } = options;
  const mine = ahead?.id === entry.id ? ahead : null;
  if (mine) {
    ahead = null;
    mine.report = onProgress;
    signal.addEventListener("abort", () => mine.controller.abort(), { once: true });
    try {
      return await mine.job;
    } catch (error) {
      if (signal.aborted) throw error;
    }
  } else stopAhead();
  return (await openedCopy(entry)) ?? fetchPicture(entry, signal, onProgress);
}

/** Fetches the next photo while the person looks at this one, so a swipe shows it at once. */
export async function fetchAhead(entry: FileEntry): Promise<void> {
  if (!features.media.nextPhoto || !canKeep(entry) || isKept(entry.id)) return;
  const net = (navigator as Navigator & { connection?: { type?: string; saveData?: boolean } }).connection;
  const on = { type: net?.type, saveData: net?.saveData ?? false };
  // So small that a phone which can't tell its connection may have it too.
  if (isPhone() && entry.light) {
    if (mayFetchAhead({ ...on, phone: false })) await lightPicture(entry);
    return;
  }
  if (entry.size > AHEAD_LIMIT || previewMode(entry.name, entry.mime) !== "image") return;
  if (ahead?.id === entry.id || !mayFetchAhead({ ...on, phone: isPhone() })) return;
  stopAhead();
  const controller = new AbortController();
  const mine = {
    id: entry.id,
    controller,
    report: (() => undefined) as Report,
    job: fetchPicture(entry, controller.signal, (done, total) => mine.report(done, total)),
  };
  ahead = mine;
  await mine.job.then(
    () => ahead === mine && (ahead = null),
    () => ahead === mine && (ahead = null),
  );
}
