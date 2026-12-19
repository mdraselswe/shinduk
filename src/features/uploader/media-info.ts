import { isPlausibleDate, mp4CreationTime } from "@/features/library/dates";
import type { FileKind } from "@/features/library/kinds";
import { AndroidFile } from "@/infrastructure/native";
import { tintOf, toJpeg } from "./image-thumb";
import { imageInfoOffThread } from "./media-worker-client";

/**
 * Reads what we can learn from a photo or video before upload: the real
 * capture date, its size in pixels, and a small JPEG thumbnail so the gallery
 * loads instantly from Telegram later. Every step is best-effort.
 */

export interface MediaInfo {
  takenAt: number | null;
  width?: number;
  height?: number;
  duration?: number;
  thumb?: Blob;
  /** The photo's average colour ("#rrggbb"), shown while its thumbnail loads. */
  tint?: string;
}

async function imageDate(file: Blob): Promise<number | null> {
  try {
    const exifr = await import("exifr");
    const data = (await exifr.parse(file, ["DateTimeOriginal", "CreateDate", "OffsetTimeOriginal"])) as
      { DateTimeOriginal?: Date; CreateDate?: Date } | undefined;
    const date = data?.DateTimeOriginal ?? data?.CreateDate;
    const ms = date instanceof Date ? date.getTime() : null;
    return ms && isPlausibleDate(ms) ? ms : null;
  } catch {
    return null;
  }
}

async function videoDate(file: Blob): Promise<number | null> {
  const window = 2 * 1024 * 1024;
  const head = new Uint8Array(await file.slice(0, Math.min(file.size, window)).arrayBuffer());
  const fromHead = mp4CreationTime(head);
  if (fromHead && isPlausibleDate(fromHead)) return fromHead;
  if (file.size <= window) return null;
  const tail = new Uint8Array(await file.slice(Math.max(0, file.size - window)).arrayBuffer());
  const fromTail = mp4CreationTime(tail);
  return fromTail && isPlausibleDate(fromTail) ? fromTail : null;
}

function videoInfo(file: Blob): Promise<Omit<MediaInfo, "takenAt">> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let settled = false;
    const done = (info: Omit<MediaInfo, "takenAt">) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      video.removeAttribute("src");
      video.load();
      resolve(info);
    };
    const timer = setTimeout(() => done({}), 8000);
    video.muted = true;
    video.preload = "metadata";
    video.playsInline = true;
    video.onloadedmetadata = () => {
      video.currentTime = Math.min(1, (video.duration || 2) / 3);
    };
    video.onseeked = () => {
      clearTimeout(timer);
      const tint = tintOf(video);
      void toJpeg(video, video.videoWidth, video.videoHeight).then((thumb) =>
        done({
          width: video.videoWidth,
          height: video.videoHeight,
          duration: Number.isFinite(video.duration) ? Math.round(video.duration) : undefined,
          ...(thumb ? { thumb } : {}),
          ...(tint ? { tint } : {}),
        }),
      );
    };
    video.onerror = () => {
      clearTimeout(timer);
      done({});
    };
    video.src = url;
  });
}

/** In the Android app the phone reads all this; only the colour is taken from its thumbnail here. */
async function androidInfo(file: AndroidFile, kind: FileKind): Promise<MediaInfo> {
  if (kind !== "photo" && kind !== "video") return { takenAt: null };
  const { takenAt, thumb: encoded, ...size } = await file.info(kind);
  const info: MediaInfo = { takenAt: takenAt && isPlausibleDate(takenAt) ? takenAt : null, ...size };
  if (!encoded) return info;
  const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  const thumb = new Blob([bytes], { type: "image/jpeg" });
  const bitmap = await createImageBitmap(thumb).catch(() => null);
  const tint = bitmap ? tintOf(bitmap) : undefined;
  bitmap?.close();
  return { ...info, thumb, ...(tint ? { tint } : {}) };
}

/** Dates, size and thumbnail are nice to have: a file never waits longer than this for them. */
export const MEDIA_INFO_LIMIT_MS = 30_000;

/**
 * Best-effort facts about a photo or video. A decoder that never answers (a
 * phone short of memory, an odd format) costs at most MEDIA_INFO_LIMIT_MS, then
 * the file uploads without them.
 */
export function readMediaInfo(file: File | Blob, name: string, kind: FileKind): Promise<MediaInfo> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ takenAt: null }), MEDIA_INFO_LIMIT_MS);
    mediaInfo(file, name, kind).then(
      (info) => {
        clearTimeout(timer);
        resolve(info);
      },
      () => {
        clearTimeout(timer);
        resolve({ takenAt: null });
      },
    );
  });
}

async function mediaInfo(file: File | Blob, name: string, kind: FileKind): Promise<MediaInfo> {
  const lower = name.toLowerCase();
  if (file instanceof AndroidFile) return androidInfo(file, kind);
  if (kind === "photo") {
    // Decoding a 12-megapixel photo takes the main thread a while: do it in the media worker.
    const [takenAt, info] = await Promise.all([imageDate(file), imageInfoOffThread(file)]);
    return { takenAt, ...info };
  }
  if (kind === "video") {
    const isMp4 = /\.(mp4|m4v|mov|3gp|3g2)$/.test(lower);
    const [takenAt, info] = await Promise.all([
      isMp4 ? videoDate(file) : Promise.resolve(null),
      videoInfo(file),
    ]);
    return { takenAt, ...info };
  }
  return { takenAt: null };
}
