import { afterEach, describe, expect, it, vi } from "vitest";
import { READ_LIMIT_MS, readBytes } from "./hashing";

/** A stored file that stops answering, as an iPhone's browser storage sometimes does. */
function silentBlob(): Blob {
  const part = { arrayBuffer: () => new Promise<ArrayBuffer>(() => undefined) };
  return { size: 10, slice: () => part } as unknown as Blob;
}

class Reader {
  result: ArrayBuffer | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  static answer: ArrayBuffer | null = null;
  readAsArrayBuffer() {
    const answer = Reader.answer;
    if (answer)
      queueMicrotask(() => {
        this.result = answer;
        this.onload?.();
      });
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("readBytes", () => {
  it("reads a normal file", async () => {
    expect([...(await readBytes(new Blob(["hello"]), 1, 3))]).toEqual([101, 108]);
  });

  it("tries the old reader when a read never answers", async () => {
    vi.useFakeTimers();
    Reader.answer = new Uint8Array([7, 8]).buffer;
    vi.stubGlobal("FileReader", Reader);
    const read = readBytes(silentBlob(), 0);
    await vi.advanceTimersByTimeAsync(READ_LIMIT_MS);
    expect([...(await read)]).toEqual([7, 8]);
  });

  it("gives up with unreadable instead of waiting forever", async () => {
    vi.useFakeTimers();
    Reader.answer = null;
    vi.stubGlobal("FileReader", Reader);
    const read = readBytes(silentBlob(), 0);
    const settled = expect(read).rejects.toThrow("unreadable");
    await vi.advanceTimersByTimeAsync(2 * READ_LIMIT_MS);
    await settled;
  });
});
