/**
 * A streaming ZIP writer, "store" method (no compression: photos and videos
 * are compressed already, and the size is known before writing, which share
 * links need). ZIP64 where a file, an offset or the count is too big for the
 * classic format. Pure: no DOM, no Telegram, so it is tested in Node.
 */

export interface ZipItem {
  /** Path inside the archive ("Photos/2024/a.jpg"). */
  name: string;
  /** Exact size in bytes: the stream must give exactly this many. */
  size: number;
  modifiedAt: number;
  open: () => ReadableStream<Uint8Array>;
}

const MAX32 = 0xffffffff;
const MAX16 = 0xffff;
const encoder = new TextEncoder();

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** Running CRC-32: start with 0, feed chunks, read the final value. */
export function crc32(chunk: Uint8Array, previous = 0): number {
  let c = (previous ^ MAX32) >>> 0;
  for (let i = 0; i < chunk.length; i += 1) c = (CRC_TABLE[(c ^ (chunk[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ MAX32) >>> 0;
}

function dosDateTime(ms: number): { time: number; date: number } {
  const d = new Date(Math.max(ms, Date.UTC(1980, 0, 2)));
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

class Writer {
  readonly bytes: Uint8Array;
  private view: DataView;
  private at = 0;
  constructor(size: number) {
    this.bytes = new Uint8Array(size);
    this.view = new DataView(this.bytes.buffer);
  }
  u16(v: number) {
    this.view.setUint16(this.at, v, true);
    this.at += 2;
    return this;
  }
  u32(v: number) {
    this.view.setUint32(this.at, v >>> 0, true);
    this.at += 4;
    return this;
  }
  u64(v: number) {
    this.view.setBigUint64(this.at, BigInt(v), true);
    this.at += 8;
    return this;
  }
  raw(b: Uint8Array) {
    this.bytes.set(b, this.at);
    this.at += b.length;
    return this;
  }
}

const big = (size: number) => size >= MAX32;
const localSize = (name: Uint8Array, size: number) => 30 + name.length + (big(size) ? 20 : 0);
const descriptorSize = (size: number) => (big(size) ? 24 : 16);
function centralExtra(size: number, offset: number): number {
  const fields = (big(size) ? 16 : 0) + (offset >= MAX32 ? 8 : 0);
  return fields ? 4 + fields : 0;
}

/** Makes every path unique ("a.jpg", "a (2).jpg"), keeping folders. */
export function uniqueNames(names: readonly string[]): string[] {
  const seen = new Set<string>();
  return names.map((raw) => {
    const name = raw.replace(/^\/+/, "").replace(/\\/g, "/") || "file";
    if (!seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      return name;
    }
    const dot = name.lastIndexOf(".");
    const slash = name.lastIndexOf("/");
    const [base, ext] = dot > slash + 1 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    for (let n = 2; ; n += 1) {
      const next = `${base} (${String(n)})${ext}`;
      if (!seen.has(next.toLowerCase())) {
        seen.add(next.toLowerCase());
        return next;
      }
    }
  });
}

/** The archive's exact size in bytes, before writing it. */
export function zipSize(items: readonly Pick<ZipItem, "name" | "size">[]): number {
  let offset = 0;
  let central = 0;
  for (const item of items) {
    const name = encoder.encode(item.name);
    central += 46 + name.length + centralExtra(item.size, offset);
    offset += localSize(name, item.size) + item.size + descriptorSize(item.size);
  }
  return offset + central + endSize(items.length, offset, central);
}

function endSize(count: number, centralOffset: number, centralSize: number): number {
  const z64 = count >= MAX16 || centralOffset >= MAX32 || centralSize >= MAX32;
  return 22 + (z64 ? 56 + 20 : 0);
}

/** The archive as a stream: one file at a time, never more than one chunk in memory. */
export function zipStream(
  items: readonly ZipItem[],
  options: { onProgress?: (done: number) => void; signal?: AbortSignal } = {},
): ReadableStream<Uint8Array> {
  const records: {
    name: Uint8Array;
    size: number;
    crc: number;
    offset: number;
    time: number;
    date: number;
  }[] = [];
  let offset = 0;
  let index = 0;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let crc = 0;
  let written = 0;
  let finished = false;
  let dataDone = 0;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      options.signal?.throwIfAborted();
      if (finished) return controller.close();
      const item = items[index];
      if (!item) {
        controller.enqueue(centralDirectory(records, offset));
        finished = true;
        return;
      }
      const name = encoder.encode(item.name);
      if (!reader) {
        const { time, date } = dosDateTime(item.modifiedAt);
        const z64 = big(item.size);
        const w = new Writer(localSize(name, item.size));
        w.u32(0x04034b50)
          .u16(z64 ? 45 : 20)
          .u16(0x0808) // sizes in the data descriptor; UTF-8 names
          .u16(0)
          .u16(time)
          .u16(date)
          .u32(0)
          .u32(z64 ? MAX32 : 0)
          .u32(z64 ? MAX32 : 0)
          .u16(name.length)
          .u16(z64 ? 20 : 0)
          .raw(name);
        if (z64) w.u16(1).u16(16).u64(0).u64(0);
        records.push({ name, size: item.size, crc: 0, offset, time, date });
        offset += w.bytes.length;
        crc = 0;
        written = 0;
        reader = item.open().getReader();
        controller.enqueue(w.bytes);
        return;
      }
      const { done, value } = await reader.read();
      if (!done) {
        crc = crc32(value, crc);
        written += value.byteLength;
        offset += value.byteLength;
        dataDone += value.byteLength;
        options.onProgress?.(dataDone);
        controller.enqueue(value);
        return;
      }
      if (written !== item.size) throw new Error(`zip-size:${item.name}`);
      const record = records[records.length - 1];
      if (record) record.crc = crc;
      const z64 = big(item.size);
      const w = new Writer(descriptorSize(item.size));
      w.u32(0x08074b50).u32(crc);
      if (z64) w.u64(item.size).u64(item.size);
      else w.u32(item.size).u32(item.size);
      offset += w.bytes.length;
      reader = null;
      index += 1;
      controller.enqueue(w.bytes);
    },
    async cancel(reason) {
      await reader?.cancel(reason);
    },
  });
}

function centralDirectory(
  records: { name: Uint8Array; size: number; crc: number; offset: number; time: number; date: number }[],
  centralOffset: number,
): Uint8Array {
  let centralSize = 0;
  for (const r of records) centralSize += 46 + r.name.length + centralExtra(r.size, r.offset);
  const count = records.length;
  const z64End = count >= MAX16 || centralOffset >= MAX32 || centralSize >= MAX32;
  const w = new Writer(centralSize + endSize(count, centralOffset, centralSize));
  for (const r of records) {
    const z64Size = big(r.size);
    const z64Offset = r.offset >= MAX32;
    const extra = centralExtra(r.size, r.offset);
    w.u32(0x02014b50)
      .u16(45)
      .u16(z64Size || z64Offset ? 45 : 20)
      .u16(0x0808)
      .u16(0)
      .u16(r.time)
      .u16(r.date)
      .u32(r.crc)
      .u32(z64Size ? MAX32 : r.size)
      .u32(z64Size ? MAX32 : r.size)
      .u16(r.name.length)
      .u16(extra)
      .u16(0)
      .u16(0)
      .u16(0)
      .u32(0)
      .u32(z64Offset ? MAX32 : r.offset)
      .raw(r.name);
    if (extra) {
      w.u16(1).u16(extra - 4);
      if (z64Size) w.u64(r.size).u64(r.size);
      if (z64Offset) w.u64(r.offset);
    }
  }
  if (z64End) {
    const recordAt = centralOffset + centralSize;
    w.u32(0x06064b50)
      .u64(44)
      .u16(45)
      .u16(45)
      .u32(0)
      .u32(0)
      .u64(count)
      .u64(count)
      .u64(centralSize)
      .u64(centralOffset);
    w.u32(0x07064b50).u32(0).u64(recordAt).u32(1);
  }
  w.u32(0x06054b50)
    .u16(0)
    .u16(0)
    .u16(Math.min(count, MAX16))
    .u16(Math.min(count, MAX16))
    .u32(z64End ? MAX32 : centralSize)
    .u32(z64End ? MAX32 : centralOffset)
    .u16(0);
  return w.bytes;
}
