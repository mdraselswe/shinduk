import { decodeHeic } from "./heic";
import type { MediaInfo } from "./media-info";

/**
 * Photo thumbnails and tints. Pure canvas work with no DOM, so it runs both in
 * the media worker and, where workers can't, on the page.
 */

const THUMB_MAX = 320;

/** Average colour of an image, by drawing it into a single pixel. */
export function tintOf(source: CanvasImageSource): string | undefined {
  try {
    const canvas = new OffscreenCanvas(1, 1);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return undefined;
    ctx.drawImage(source, 0, 0, 1, 1);
    const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data;
    return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  } catch {
    return undefined;
  }
}

/** A light copy bigger than this saves too little. */
const LIGHT_LIMIT = 700 * 1024;

/** A JPEG at most `longest` pixels long and `limit` bytes big, or nothing. */
export async function toJpeg(
  source: CanvasImageSource,
  width: number,
  height: number,
  longest = THUMB_MAX,
  limit = 190 * 1024,
): Promise<Blob | undefined> {
  const scale = Math.min(1, longest / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  if (longest > THUMB_MAX) ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, w, h);
  for (const quality of [0.8, 0.6, 0.4]) {
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    if (blob.size < limit) return blob;
  }
  return undefined;
}

/**
 * Size, thumbnail and tint of a photo. Runs in the media worker (or here when workers can't).
 * `heic`: also of a HEIC photo this browser can't read by itself. `light`: also a
 * copy this many pixels long (light-copies.ts), when the photo is clearly bigger; 0 for none.
 */
export async function imageInfo(file: Blob, heic = false, light = 0): Promise<Omit<MediaInfo, "takenAt">> {
  try {
    const bitmap = await createImageBitmap(file).catch(() => (heic ? decodeHeic(file) : null));
    if (!bitmap) return {};
    const thumb = await toJpeg(bitmap, bitmap.width, bitmap.height);
    const tint = tintOf(bitmap);
    const copy =
      light && Math.max(bitmap.width, bitmap.height) > light * 1.25
        ? await toJpeg(bitmap, bitmap.width, bitmap.height, light, Math.min(LIGHT_LIMIT, file.size / 3))
        : undefined;
    const info = {
      width: bitmap.width,
      height: bitmap.height,
      ...(thumb ? { thumb } : {}),
      ...(copy ? { light: copy } : {}),
      ...(tint ? { tint } : {}),
    };
    bitmap.close();
    return info;
  } catch {
    return {};
  }
}
