/**
 * Reads the list of files in a .zip and streams each one out, without loading
 * the archive into memory. Handles ZIP64 (Google Takeout parts are up to 50 GB),
 * stored and deflated entries. Encrypted entries and other methods are listed
 * with `supported: false`.
 */

export interface ZipEntry {
  /** Path inside the archive, with "/" between folders. */
  path: string;
  /** Size once unpacked. */
  size: number;
  compressedSize: number;
  method: number;
  /** Where the entry's local header starts. */
  offset: number;
  /** Last change as the archive recorded it (local time, as zip tools write it). */
  modifiedAt: number;
  directory: boolean;
  supported: boolean;
}

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX16 = 0xffff;
const MAX32 = 0xffffffff;

export class ZipError extends Error {
  constructor(public readonly reason: "not-zip" | "damaged") {
    super(reason === "not-zip" ? "This is not a .zip file" : "The .zip file is damaged or incomplete");
  }
}

async function bytes(blob: Blob, start: number, end: number): Promise<DataView> {
  const buffer = await blob.slice(Math.max(0, start), Math.min(blob.size, end)).arrayBuffer();
  return new DataView(buffer);
}

const u64 = (view: DataView, at: number) => Number(view.getBigUint64(at, true));

function dosTime(date: number, time: number): number {
  const year = 1980 + (date >> 9);
  const month = ((date >> 5) & 0xf) - 1;
  const day = date & 0x1f;
  const stamp = new Date(year, month, day, time >> 11, (time >> 5) & 0x3f, (time & 0x1f) * 2).getTime();
  return Number.isFinite(stamp) ? stamp : 0;
}

const utf8 = new TextDecoder("utf-8");

interface Directory {
  start: number;
  size: number;
  count: number;
}

async function findDirectory(zip: Blob): Promise<Directory> {
  // The end record is in the last 22 bytes plus a comment of up to 64 KiB.
  const tailStart = Math.max(0, zip.size - (22 + MAX16));
  const tail = await bytes(zip, tailStart, zip.size);
  let at = -1;
  for (let i = tail.byteLength - 22; i >= 0; i -= 1) {
    if (tail.getUint32(i, true) === EOCD) {
      at = i;
      break;
    }
  }
  if (at < 0) throw new ZipError("not-zip");
  let count = tail.getUint16(at + 10, true);
  let size = tail.getUint32(at + 12, true);
  let start = tail.getUint32(at + 16, true);
  if (count === MAX16 || size === MAX32 || start === MAX32) {
    const locatorAt = at - 20;
    if (locatorAt < 0 || tail.getUint32(locatorAt, true) !== ZIP64_LOCATOR) throw new ZipError("damaged");
    const recordAt = u64(tail, locatorAt + 8);
    const record = await bytes(zip, recordAt, recordAt + 56);
    if (record.byteLength < 56 || record.getUint32(0, true) !== ZIP64_EOCD) throw new ZipError("damaged");
    count = u64(record, 32);
    size = u64(record, 40);
    start = u64(record, 48);
  }
  if (start + size > zip.size) throw new ZipError("damaged");
  return { start, size, count };
}

/** Every entry in the archive, in the order the archive lists them. */
export async function readZipEntries(zip: Blob): Promise<ZipEntry[]> {
  const dir = await findDirectory(zip);
  const view = await bytes(zip, dir.start, dir.start + dir.size);
  const entries: ZipEntry[] = [];
  let at = 0;
  for (let n = 0; n < dir.count; n += 1) {
    if (at + 46 > view.byteLength || view.getUint32(at, true) !== CENTRAL) throw new ZipError("damaged");
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const time = view.getUint16(at + 12, true);
    const date = view.getUint16(at + 14, true);
    let compressedSize = view.getUint32(at + 20, true);
    let size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    let offset = view.getUint32(at + 42, true);
    const nameBytes = new Uint8Array(view.buffer, view.byteOffset + at + 46, nameLength);
    const path = utf8.decode(nameBytes).replaceAll("\\", "/");

    // ZIP64 sizes and offset come from the extra field, in this order, only for the fields set to the maximum.
    let extra = at + 46 + nameLength;
    const extraEnd = extra + extraLength;
    while (extra + 4 <= extraEnd) {
      const id = view.getUint16(extra, true);
      const length = view.getUint16(extra + 2, true);
      if (id === 1) {
        let field = extra + 4;
        if (size === MAX32) {
          size = u64(view, field);
          field += 8;
        }
        if (compressedSize === MAX32) {
          compressedSize = u64(view, field);
          field += 8;
        }
        if (offset === MAX32) offset = u64(view, field);
      }
      extra += 4 + length;
    }

    const directory = path.endsWith("/");
    entries.push({
      path,
      size,
      compressedSize,
      method,
      offset,
      modifiedAt: dosTime(date, time),
      directory,
      supported: (flags & 1) === 0 && (method === 0 || method === 8),
    });
    at = extraEnd + commentLength;
  }
  return entries;
}

/** The unpacked contents of one entry, as a stream. */
export async function openZipEntry(zip: Blob, entry: ZipEntry): Promise<ReadableStream<Uint8Array>> {
  if (!entry.supported) throw new ZipError("damaged");
  const local = await bytes(zip, entry.offset, entry.offset + 30);
  if (local.byteLength < 30 || local.getUint32(0, true) !== LOCAL) throw new ZipError("damaged");
  const start = entry.offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
  if (start + entry.compressedSize > zip.size) throw new ZipError("damaged");
  const raw = zip.slice(start, start + entry.compressedSize).stream();
  return entry.method === 0 ? raw : raw.pipeThrough(new DecompressionStream("deflate-raw"));
}

/**
 * A path from an archive that is safe to write under a folder: no "..", no
 * drive letters, no empty parts. Null when nothing safe is left.
 */
export function safeZipPath(path: string): string | null {
  const parts = path
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part && part !== "." && part !== "..")
    .map((part) => part.replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/\.+$/, "_"));
  if (/^[a-z]:$/i.test(path.split("/")[0] ?? "")) parts.shift();
  return parts.length ? parts.join("/") : null;
}
