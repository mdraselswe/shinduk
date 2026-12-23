/**
 * HEIC photos (iPhone) where the browser can't read them, as on Windows: a
 * decoder of a few MB is loaded for the thumbnail only then, and does one
 * photo at a time, because it holds the whole picture in memory.
 */

/** A bigger one is backed up without a thumbnail. */
const HEIC_LIMIT = 40 * 1024 * 1024;
const BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

/** Told by its first bytes: names and types are often wrong or missing. */
export async function isHeic(file: Blob): Promise<boolean> {
  const head = new TextDecoder("latin1").decode(await file.slice(4, 12).arrayBuffer());
  return head.startsWith("ftyp") && BRANDS.has(head.slice(4));
}

let last: Promise<unknown> = Promise.resolve();

export async function decodeHeic(file: Blob): Promise<ImageBitmap | null> {
  if (file.size > HEIC_LIMIT || !(await isHeic(file))) return null;
  const mine = last.then(async () => {
    const { heicTo } = await import("heic-to");
    return heicTo({ blob: file, type: "bitmap" });
  });
  last = mine.catch(() => undefined);
  return mine;
}
