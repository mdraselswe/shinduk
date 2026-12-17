/**
 * When was this photo/video actually taken? The modified time from a file
 * picker is often the copy date (especially on phones), so we prefer the
 * capture date stored inside the file: EXIF for images (via exifr, loaded
 * lazily by the caller) and the `mvhd` box for MP4/MOV videos (parsed here).
 */

const MP4_EPOCH_OFFSET = 2_082_844_800; // seconds between 1904-01-01 and 1970-01-01

/** Earliest and latest plausible capture time (1990 … one day in the future). */
export function isPlausibleDate(ms: number, now = Date.now()): boolean {
  return Number.isFinite(ms) && ms > Date.UTC(1990, 0, 1) && ms < now + 86_400_000;
}

/**
 * Finds the movie header creation time in an MP4/MOV byte range. `moov` can
 * sit at the start or the end of the file, so callers pass both ends.
 */
export function mp4CreationTime(data: Uint8Array): number | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const find = (start: number, end: number, depth: number): number | null => {
    let offset = start;
    while (offset + 8 <= end) {
      let size = view.getUint32(offset);
      const type = String.fromCharCode(
        data[offset + 4] ?? 0,
        data[offset + 5] ?? 0,
        data[offset + 6] ?? 0,
        data[offset + 7] ?? 0,
      );
      let header = 8;
      if (size === 1 && offset + 16 <= end) {
        size = Number(view.getBigUint64(offset + 8));
        header = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < header) return null;
      if (type === "mvhd" && offset + header + 12 <= end) {
        const version = data[offset + header] ?? 0;
        const seconds =
          version === 1 && offset + header + 12 <= end
            ? Number(view.getBigUint64(offset + header + 4))
            : view.getUint32(offset + header + 4);
        if (seconds === 0) return null;
        return (seconds - MP4_EPOCH_OFFSET) * 1000;
      }
      if (type === "moov" && depth < 2) {
        const found = find(offset + header, Math.min(end, offset + size), depth + 1);
        if (found !== null) return found;
      }
      offset += size;
    }
    return null;
  };
  // Scan for a box start: the slice may begin mid-file (tail of the file).
  for (let i = 0; i + 8 <= data.byteLength; i += 1) {
    if (data[i + 4] === 0x6d && data[i + 5] === 0x6f && data[i + 6] === 0x6f && data[i + 7] === 0x76) {
      const found = find(i, data.byteLength, 0);
      if (found !== null) return found;
    }
    if (i === 0) {
      const found = find(0, data.byteLength, 0);
      if (found !== null) return found;
    }
  }
  return null;
}

/** Parses an EXIF-style "2024:03:12 18:04:55" (local time, no zone) as if it were in `timeZoneOffsetMin`. */
export function parseExifDate(text: string, timeZoneOffsetMin = 0): number | null {
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(text.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number) as [number, number, number, number, number, number, number];
  return Date.UTC(y, mo - 1, d, h, mi, s) - timeZoneOffsetMin * 60_000;
}

export interface DateGroupKey {
  year: number;
  month: number;
  day: number;
}

const partFormats = new Map<string, Intl.DateTimeFormat>();

/** Calendar parts of a timestamp in the given IANA time zone (Asia/Dhaka by default for this app). */
export function dateParts(ms: number, timeZone: string): DateGroupKey {
  let format = partFormats.get(timeZone);
  if (!format) {
    // Making a formatter is slow; grouping tens of thousands of photos reuses one per zone.
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    partFormats.set(timeZone, format);
  }
  const out: DateGroupKey = { year: 0, month: 0, day: 0 };
  for (const p of format.formatToParts(new Date(ms))) {
    if (p.type === "year" || p.type === "month" || p.type === "day") out[p.type] = Number(p.value);
  }
  return out;
}

export interface DatedItem {
  takenAt?: number | null;
  modifiedAt: number;
}

/** The date we sort and group by. */
export function effectiveDate(item: DatedItem): number {
  return item.takenAt && isPlausibleDate(item.takenAt) ? item.takenAt : item.modifiedAt;
}

export interface MonthGroup<T> {
  key: string;
  year: number;
  month: number;
  items: T[];
}

/**
 * Groups items into months, newest first; items inside a month are newest first too.
 * The list is sorted, so a stretch that starts and ends in the same month is
 * that month throughout: only the edges need a calendar, not every photo.
 */
export function groupByMonth<T extends DatedItem>(items: readonly T[], timeZone: string): MonthGroup<T>[] {
  const sorted = [...items].sort((a, b) => effectiveDate(b) - effectiveDate(a));
  const partsAt = (i: number) => dateParts(effectiveDate(sorted[i] as T), timeZone);
  const groups: MonthGroup<T>[] = [];
  let start = 0;
  while (start < sorted.length) {
    const { year, month } = partsAt(start);
    // Binary search for the last item of this month.
    let low = start;
    let high = sorted.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      const p = partsAt(middle);
      if (p.year === year && p.month === month) low = middle;
      else high = middle - 1;
    }
    groups.push({
      key: `${String(year)}-${String(month).padStart(2, "0")}`,
      year,
      month,
      items: sorted.slice(start, low + 1),
    });
    start = low + 1;
  }
  return groups;
}
