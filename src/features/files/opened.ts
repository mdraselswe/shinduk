import { features } from "@/config";
import { previewMode, type FileEntry } from "@/features/library";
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

async function fetchPicture(entry: FileEntry, signal: AbortSignal, onProgress: Report): Promise<Blob> {
  let blob = await fileBlob(entry, { signal, onProgress });
  // A download that was stopped can end early without an error: never keep half a picture.
  signal.throwIfAborted();
  const whole = blob.size === entry.size;
  if (previewMode(entry.name, entry.mime) === "heic") {
    const { heicTo } = await import("heic-to");
    blob = await heicTo({ blob, type: "image/jpeg", quality: 0.9 });
  }
  if (whole) void keepOpened(entry, blob);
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
  if (!features.media.nextPhoto || !canKeep(entry) || entry.size > AHEAD_LIMIT) return;
  if (previewMode(entry.name, entry.mime) !== "image" || ahead?.id === entry.id) return;
  const net = (navigator as Navigator & { connection?: { type?: string; saveData?: boolean } }).connection;
  if (!mayFetchAhead({ type: net?.type, saveData: net?.saveData ?? false, phone: isPhone() })) return;
  if (isKept(entry.id)) return;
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
