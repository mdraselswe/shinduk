/** Test helper: builds small .zip files in memory. */

export interface Input {
  path: string;
  data: Uint8Array;
  deflate?: boolean;
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A small zip writer for the tests; `zip64` writes every size and offset the ZIP64 way. */
export async function makeZip(inputs: Input[], zip64 = false): Promise<Blob> {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const enc = new TextEncoder();
  for (const input of inputs) {
    const name = enc.encode(input.path);
    const body = input.deflate ? await deflateRaw(input.data) : input.data;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, input.deflate ? 8 : 0, true);
    local.setUint16(12, ((2024 - 1980) << 9) | (3 << 5) | 15, true);
    local.setUint32(18, body.length, true);
    local.setUint32(22, input.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, body);

    const extra = zip64 ? new DataView(new ArrayBuffer(28)) : null;
    if (extra) {
      extra.setUint16(0, 1, true);
      extra.setUint16(2, 24, true);
      extra.setBigUint64(4, BigInt(input.data.length), true);
      extra.setBigUint64(12, BigInt(body.length), true);
      extra.setBigUint64(20, BigInt(offset), true);
    }
    const head = new DataView(new ArrayBuffer(46));
    head.setUint32(0, 0x02014b50, true);
    head.setUint16(8, 0x0800, true);
    head.setUint16(10, input.deflate ? 8 : 0, true);
    head.setUint16(14, ((2024 - 1980) << 9) | (3 << 5) | 15, true);
    head.setUint32(20, zip64 ? 0xffffffff : body.length, true);
    head.setUint32(24, zip64 ? 0xffffffff : input.data.length, true);
    head.setUint16(28, name.length, true);
    head.setUint16(30, extra ? extra.byteLength : 0, true);
    head.setUint32(42, zip64 ? 0xffffffff : offset, true);
    central.push(new Uint8Array(head.buffer), name, ...(extra ? [new Uint8Array(extra.buffer)] : []));
    offset += 30 + name.length + body.length;
  }
  const dirSize = central.reduce((sum, part) => sum + part.length, 0);
  const tail: Uint8Array[] = [];
  if (zip64) {
    const record = new DataView(new ArrayBuffer(56));
    record.setUint32(0, 0x06064b50, true);
    record.setBigUint64(4, 44n, true);
    record.setBigUint64(24, BigInt(inputs.length), true);
    record.setBigUint64(32, BigInt(inputs.length), true);
    record.setBigUint64(40, BigInt(dirSize), true);
    record.setBigUint64(48, BigInt(offset), true);
    const locator = new DataView(new ArrayBuffer(20));
    locator.setUint32(0, 0x07064b50, true);
    locator.setBigUint64(8, BigInt(offset + dirSize), true);
    locator.setUint32(16, 1, true);
    tail.push(new Uint8Array(record.buffer), new Uint8Array(locator.buffer));
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, zip64 ? 0xffff : inputs.length, true);
  end.setUint16(10, zip64 ? 0xffff : inputs.length, true);
  end.setUint32(12, zip64 ? 0xffffffff : dirSize, true);
  end.setUint32(16, zip64 ? 0xffffffff : offset, true);
  tail.push(new Uint8Array(end.buffer));
  return new Blob([...parts, ...central, ...tail] as BlobPart[]);
}
