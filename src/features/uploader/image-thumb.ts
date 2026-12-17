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

export async function toJpeg(
  source: CanvasImageSource,
  width: number,
  height: number,
): Promise<Blob | undefined> {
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

/** Size, thumbnail and tint of a photo. Runs in the media worker (or here when workers can't). */
export async function imageInfo(file: Blob): Promise<Omit<MediaInfo, "takenAt">> {
  try {
    const bitmap = await createImageBitmap(file);
    const thumb = await toJpeg(bitmap, bitmap.width, bitmap.height);
    const tint = tintOf(bitmap);
    const info = {
      width: bitmap.width,
      height: bitmap.height,
      ...(thumb ? { thumb } : {}),
      ...(tint ? { tint } : {}),
    };
    bitmap.close();
    return info;
  } catch {
    return {};
  }
}
