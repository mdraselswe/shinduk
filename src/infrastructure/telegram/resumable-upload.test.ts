// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  CHECKPOINT_LIFE_MS,
  isExpiredUpload,
  uploadPartSize,
  uploadResumable,
  usableCheckpoint,
} from "./resumable-upload";
import type { UploadCheckpoint } from "./types";

const KiB = 1024;
const MiB = 1024 * KiB;

/** A file whose every part is different, so a part in the wrong place is noticed. */
function bigFile(size: number): Blob {
  const data = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) data[i] = (i / KiB) % 251;
  return new Blob([data]);
}

/** Telegram's side: keeps the parts it was sent. */
function server() {
  const parts = new Map<number, Uint8Array>();
  const calls: number[] = [];
  return {
    parts,
    calls,
    async file() {
      const ordered = [...parts.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, bytes]) => new Blob([bytes.slice()]));
      return new Uint8Array(await new Blob(ordered).arrayBuffer());
    },
  };
}

describe("uploadResumable", () => {
  it("carries on after a cut without sending finished parts again", async () => {
    const file = bigFile(12 * MiB + 77);
    const tg = server();
    let checkpoint: UploadCheckpoint | null = null;
    const run = (failAt: number | null) =>
      uploadResumable({
        file,
        newFileId: () => "42",
        from: checkpoint,
        parallel: 3,
        onCheckpoint: (c) => (checkpoint = c),
        sendPart: ({ index, bytes }) => {
          if (failAt !== null && index >= failAt) return Promise.reject(new Error("network down"));
          tg.calls.push(index);
          tg.parts.set(index, bytes);
          return Promise.resolve();
        },
      });

    await expect(run(40)).rejects.toThrow("network down");
    const reached = (checkpoint as UploadCheckpoint | null)?.sentThrough ?? 0;
    expect(reached).toBe(40);

    tg.calls.length = 0;
    const done = await run(null);
    expect(done).toEqual({ fileId: "42", parts: 97 });
    expect(Math.min(...tg.calls)).toBe(40);
    expect(tg.calls).toHaveLength(57);
    // Compared as buffers: a matcher walks 12 million numbers one by one.
    expect(Buffer.compare(await tg.file(), new Uint8Array(await file.arrayBuffer()))).toBe(0);
  });

  it("hands out every part it reads, in order, before sending it", async () => {
    const file = bigFile(900 * KiB + 5);
    const got: { start: number; bytes: Uint8Array }[] = [];
    await uploadResumable({
      file,
      newFileId: () => "1",
      from: null,
      parallel: 4,
      onCheckpoint: () => undefined,
      onRead: (start, bytes) => got.push({ start, bytes }),
      sendPart: ({ index }) => {
        expect(got.length).toBeGreaterThan(index);
        return new Promise((resolve) => setTimeout(resolve, 5 - (index % 5)));
      },
    });
    expect(got.map((p) => p.start)).toEqual(got.map((_, i) => i * 128 * KiB));
    const read = new Uint8Array(await new Blob(got.map((p) => p.bytes.slice())).arrayBuffer());
    expect(Buffer.compare(read, new Uint8Array(await file.arrayBuffer()))).toBe(0);
  });

  it("only remembers the unbroken run of parts when they finish out of order", async () => {
    const waiting = new Map<number, () => void>();
    const seen: number[] = [];
    const run = uploadResumable({
      file: bigFile(384 * KiB),
      newFileId: () => "1",
      from: null,
      parallel: 3,
      onCheckpoint: (c) => seen.push(c.sentThrough),
      sendPart: ({ index }) => new Promise((resolve) => waiting.set(index, () => resolve())),
    });
    await expect.poll(() => waiting.size).toBe(3);
    waiting.get(2)?.();
    await expect.poll(() => seen.length).toBe(1);
    waiting.get(0)?.();
    await expect.poll(() => seen.length).toBe(2);
    waiting.get(1)?.();
    await run;
    expect(seen).toEqual([0, 1, 3]);
  });

  it("stops when told to", async () => {
    const controller = new AbortController();
    const run = uploadResumable({
      file: bigFile(11 * MiB),
      newFileId: () => "1",
      from: null,
      parallel: 1,
      signal: controller.signal,
      onCheckpoint: () => controller.abort(new Error("paused")),
      sendPart: () => Promise.resolve(),
    });
    await expect(run).rejects.toThrow("paused");
  });
});

describe("usableCheckpoint", () => {
  const size = 20 * MiB;
  const good: UploadCheckpoint = {
    fileId: "1",
    partSize: uploadPartSize(size),
    size,
    sentThrough: 4,
    at: 1000,
  };
  it("keeps a fresh one for the same file", () => {
    expect(usableCheckpoint(good, size, 2000)).toBe(good);
  });
  it("drops one that is old, for another size, or from the future", () => {
    expect(usableCheckpoint(good, size, 1000 + CHECKPOINT_LIFE_MS)).toBeNull();
    expect(usableCheckpoint(good, size + 1, 2000)).toBeNull();
    expect(usableCheckpoint(good, size, 500)).toBeNull();
    expect(usableCheckpoint(null, size, 2000)).toBeNull();
  });
});

describe("uploadPartSize", () => {
  it("stays within Telegram's 4000 parts (8000 with Premium)", () => {
    for (const mb of [11, 250, 251, 750, 751, 1992]) {
      expect(Math.ceil((mb * MiB) / uploadPartSize(mb * MiB))).toBeLessThanOrEqual(4000);
    }
    expect(Math.ceil((3992 * MiB) / uploadPartSize(3992 * MiB))).toBeLessThanOrEqual(8000);
  });
});

describe("isExpiredUpload", () => {
  it("knows Telegram's answers for parts it dropped", () => {
    expect(isExpiredUpload(new Error("FILE_PART_12_MISSING"))).toBe(true);
    expect(isExpiredUpload(new Error("FILE_PARTS_INVALID"))).toBe(true);
    expect(isExpiredUpload(new Error("FLOOD_WAIT_3"))).toBe(false);
  });
});
