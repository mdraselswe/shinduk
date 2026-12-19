/**
 * Large-file splitting. Telegram accepts up to 4000 upload parts of 512 KiB
 * (2 000 MiB) per file on a free account and 8000 parts (4 000 MiB) with
 * Premium. We stay a little under the limit so a part never gets rejected.
 */

const MiB = 1024 * 1024;

export const PART_LIMIT_FREE = 2000 * MiB;
export const PART_LIMIT_PREMIUM = 4000 * MiB;

/** Safety margin below Telegram's hard limit. */
const SAFETY = 8 * MiB;

/**
 * Piece size for a file whose upload was cut for so long that Telegram dropped
 * what had arrived. A finished piece is a message and never expires, so even a
 * very poor connection gets through a big file piece by piece.
 */
export const SAFE_PIECE = 256 * MiB;

export interface PartPlan {
  index: number;
  count: number;
  start: number;
  end: number;
  size: number;
}

export function maxPartSize(premium: boolean): number {
  return (premium ? PART_LIMIT_PREMIUM : PART_LIMIT_FREE) - SAFETY;
}

/** Splits a file of `size` bytes into evenly sized parts no bigger than `limit`. */
export function planParts(size: number, limit: number): PartPlan[] {
  if (!Number.isFinite(size) || size < 0) throw new RangeError("size must be a non-negative number");
  if (limit <= 0) throw new RangeError("limit must be positive");
  const count = Math.max(1, Math.ceil(size / limit));
  // Even parts, aligned to 512 KiB so each one uploads in whole Telegram parts.
  const align = 512 * 1024;
  const even = Math.ceil(size / count / align) * align;
  const parts: PartPlan[] = [];
  for (let index = 0; index < count; index += 1) {
    const start = Math.min(index * even, size);
    const end = index === count - 1 ? size : Math.min(start + even, size);
    parts.push({ index, count, start, end, size: end - start });
  }
  return parts;
}

/** File name of one part as it appears inside Telegram: "movie.mkv.part2of3". */
export function partFileName(name: string, part: Pick<PartPlan, "index" | "count">): string {
  return part.count === 1 ? name : `${name}.part${part.index + 1}of${part.count}`;
}
