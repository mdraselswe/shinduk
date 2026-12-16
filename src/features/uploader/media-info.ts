import { isPlausibleDate, mp4CreationTime } from "@/features/library/dates";
import type { FileKind } from "@/features/library/kinds";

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
}

const THUMB_MAX = 320;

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

async function toJpeg(source: CanvasImageSource, width: number, height: number): Promise<Blob | undefined> {
  const scale = Math.min(1, THUMB_MAX / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  ctx.drawImage(source, 0, 0, w, h);
  for (const quality of [0.8, 0.6, 0.4]) {
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    if (blob.size < 190 * 1024) return blob;
  }
  return undefined;
}

async function imageInfo(file: Blob): Promise<Omit<MediaInfo, "takenAt">> {
  try {
    const bitmap = await createImageBitmap(file);
    const info = {
      width: bitmap.width,
      height: bitmap.height,
      thumb: await toJpeg(bitmap, bitmap.width, bitmap.height),
    };
    bitmap.close();
    return info;
  } catch {
    return {};
  }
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
      void toJpeg(video, video.videoWidth, video.videoHeight).then((thumb) =>
        done({
          width: video.videoWidth,
          height: video.videoHeight,
          duration: Number.isFinite(video.duration) ? Math.round(video.duration) : undefined,
          ...(thumb ? { thumb } : {}),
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

export async function readMediaInfo(file: File | Blob, name: string, kind: FileKind): Promise<MediaInfo> {
  const lower = name.toLowerCase();
  if (kind === "photo") {
    const [takenAt, info] = await Promise.all([imageDate(file), imageInfo(file)]);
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
