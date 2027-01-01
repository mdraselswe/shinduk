/** A library row is read whole again and again, and goes into the index backup: a long text is cut. */
export const MAX_TEXT = 20_000;

/** What was read, without the empty lines and stray marks a picture leaves. Pure. */
export function tidyText(raw: string): string {
  return raw
    .normalize("NFC")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
    .join("\n")
    .slice(0, MAX_TEXT);
}

/** Size to read a picture at: big enough for small print, small enough for a phone. Pure. */
export function readingSize(
  width: number,
  height: number,
  longest = 2400,
): { width: number; height: number } {
  const scale = Math.min(1, longest / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
