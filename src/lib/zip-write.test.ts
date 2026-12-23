// @vitest-environment node
import { describe, expect, it } from "vitest";
import { crc32, uniqueNames, zipSize, zipStream } from "./zip-write";

const enc = new TextEncoder();
const item = (name: string, body: string) => {
  const bytes = enc.encode(body);
  return {
    name,
    size: bytes.length,
    modifiedAt: Date.UTC(2024, 0, 1),
    open: () =>
      new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(bytes);
          c.close();
        },
      }),
  };
};

describe("zip", () => {
  it("computes CRC-32", () => {
    expect(crc32(enc.encode("hello"))).toBe(0x3610a686);
    expect(crc32(enc.encode("lo"), crc32(enc.encode("hel")))).toBe(0x3610a686);
  });

  it("writes exactly the size it promised, with the ZIP signatures", async () => {
    const items = [item("a/b.txt", "hello"), item("ছবি.txt", "শিন্দুক")];
    const out = new Uint8Array(await new Response(zipStream(items)).arrayBuffer());
    expect(out.length).toBe(zipSize(items));
    const view = new DataView(out.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(out.length - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(out.length - 22 + 10, true)).toBe(2);
  });

  it("fails when a file gives fewer bytes than its size", async () => {
    const short = { ...item("a.txt", "abc"), size: 10 };
    await expect(new Response(zipStream([short])).arrayBuffer()).rejects.toThrow(/zip-size/);
  });

  it("keeps names unique", () => {
    expect(uniqueNames(["a.jpg", "A.jpg", "a.jpg", "dir.v2/x"])).toEqual([
      "a.jpg",
      "A (2).jpg",
      "a (3).jpg",
      "dir.v2/x",
    ]);
  });
});
