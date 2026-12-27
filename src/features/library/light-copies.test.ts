// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { libraryDb, META, setMeta } from "./db";
import {
  giveUpLights,
  keepLight,
  lightCopy,
  LIGHTS_PER_PACK,
  piecesFor,
  planPack,
  sendLights,
} from "./light-copies";
import type { FileEntry } from "./types";

const KiB = 1024;
const sent = new Map<number, Uint8Array>();
const { sendDocument, deleteMessages } = vi.hoisted(() => ({
  sendDocument: vi.fn<(input: { file: Blob }) => Promise<{ messageId: number }>>(),
  deleteMessages: vi.fn<(chatId: number, ids: number[]) => Promise<void>>(() => Promise.resolve()),
}));
vi.mock("@/infrastructure/telegram", () => ({
  telegram: () => ({
    sendDocument,
    deleteMessages,
    /** As strict as Telegram about where a piece may start and end. */
    downloadChunk: ({ messageId, offset, limit }: { messageId: number; offset: number; limit: number }) => {
      const file = sent.get(messageId);
      const fits = offset % (4 * KiB) === 0 && limit % (4 * KiB) === 0 && (1024 * KiB) % limit === 0;
      const inside = Math.floor(offset / (1024 * KiB)) === Math.floor((offset + limit - 1) / (1024 * KiB));
      if (!file || !fits || !inside) return Promise.reject(new Error("LIMIT_INVALID"));
      return Promise.resolve(file.slice(offset, offset + limit));
    },
  }),
}));

const photo = (id: string, patch: Partial<FileEntry> = {}): FileEntry => ({
  id,
  sourceId: "s",
  path: `${id}.jpg`,
  name: `${id}.jpg`,
  size: 5_000_000,
  mime: "image/jpeg",
  kind: "photo",
  modifiedAt: 1,
  takenAt: null,
  date: 1,
  hash: null,
  quick: "",
  parts: [],
  vault: false,
  uploadedAt: 1,
  trashedAt: null,
  favorite: false,
  ...patch,
});
const jpeg = (size: number, fill: number) => {
  const bytes = new Uint8Array(size).fill(fill);
  bytes.set([0xff, 0xd8]);
  return new Blob([bytes], { type: "image/jpeg" });
};

let user = 8800;
beforeEach(async () => {
  libraryDb((user += 1));
  await setMeta(META.libraryChatId, 5);
  await setMeta(META.systemTopicId, 6);
  sent.clear();
  sendDocument.mockReset();
  sendDocument.mockImplementation(async ({ file }) => {
    const messageId = 100 + sent.size;
    sent.set(messageId, new Uint8Array(await file.arrayBuffer()));
    return { messageId };
  });
  deleteMessages.mockClear();
});

describe("piecesFor", () => {
  it("covers any place with pieces Telegram gives out", () => {
    const sizes = [1, 4096, 5000, 200_000, 333_333, 700_001, 60_000, 1_300_000];
    for (const { offset, length } of planPack(sizes).places) {
      let at = offset;
      for (const p of piecesFor(offset, length)) {
        expect(p.offset).toBe(at);
        expect((1024 * KiB) % p.limit).toBe(0);
        expect(Math.floor(p.offset / (1024 * KiB))).toBe(Math.floor((p.offset + p.limit - 1) / (1024 * KiB)));
        at += p.limit;
      }
      expect(at).toBeGreaterThanOrEqual(offset + length);
    }
    expect(piecesFor(0, 200_000).length).toBeLessThanOrEqual(4);
  });
});

describe("light copies", () => {
  it("wait on the device, travel together, and come back one by one", async () => {
    const db = libraryDb();
    const sizes = { a: 150_000, b: 420_123, c: 900_777 };
    for (const [i, [id, size]] of Object.entries(sizes).entries()) {
      await db.files.add(photo(id));
      await keepLight(id, jpeg(size, i + 1));
    }
    expect(await sendLights()).toBe(0);
    expect((await lightCopy(photo("a")))?.size).toBe(sizes.a);
    expect(await sendLights({ now: true })).toBe(3);
    expect(sendDocument).toHaveBeenCalledTimes(1);
    expect(await db.lights.count()).toBe(0);
    for (const [i, [id, size]] of Object.entries(sizes).entries()) {
      const entry = await db.files.get(id);
      const copy = entry && (await lightCopy(entry));
      const bytes = new Uint8Array((await copy?.arrayBuffer()) ?? new ArrayBuffer(0));
      expect(bytes).toHaveLength(size);
      expect(bytes.at(-1)).toBe(i + 1);
    }
  });

  it("go by themselves once there are enough", async () => {
    const db = libraryDb();
    for (let i = 0; i < LIGHTS_PER_PACK; i += 1) {
      await db.files.add(photo(`p${String(i)}`));
      await keepLight(`p${String(i)}`, jpeg(5000, 1));
    }
    expect(await sendLights()).toBe(LIGHTS_PER_PACK);
  });

  it("stop after the joined file on its way when uploads are paused", async () => {
    const db = libraryDb();
    for (let i = 0; i < LIGHTS_PER_PACK * 2; i += 1) {
      await db.files.add(photo(`p${String(i)}`));
      await keepLight(`p${String(i)}`, jpeg(5000, 1));
    }
    expect(await sendLights({ stop: () => sendDocument.mock.calls.length > 0 })).toBe(LIGHTS_PER_PACK);
    expect(sendDocument).toHaveBeenCalledTimes(1);
    expect(await db.lights.count()).toBe(LIGHTS_PER_PACK);
  });

  it("are never sent for a vault photo or a deleted one", async () => {
    const db = libraryDb();
    await db.files.add(photo("secret", { vault: true }));
    await keepLight("secret", jpeg(5000, 1));
    await keepLight("gone", jpeg(5000, 1));
    expect(await sendLights({ now: true })).toBe(0);
    expect(sendDocument).not.toHaveBeenCalled();
    expect(await db.lights.count()).toBe(0);
  });

  it("go again without a photo deleted while they were on their way", async () => {
    const db = libraryDb();
    for (const id of ["x", "y"]) {
      await db.files.add(photo(id));
      await keepLight(id, jpeg(5000, 1));
    }
    const send = sendDocument.getMockImplementation();
    sendDocument.mockImplementationOnce(async (input) => {
      await db.files.delete("x");
      return (await send?.(input)) ?? { messageId: 0 };
    });
    expect(await sendLights({ now: true })).toBe(1);
    expect(deleteMessages).toHaveBeenCalledWith(5, [100]);
    expect((await db.files.get("y"))?.light?.messageId).toBe(101);
  });

  it("leave Telegram with a photo deleted for good; the others open from their originals", async () => {
    const db = libraryDb();
    for (const id of ["x", "y"]) {
      await db.files.add(photo(id));
      await keepLight(id, jpeg(5000, 1));
    }
    await sendLights({ now: true });
    const x = await db.files.get("x");
    deleteMessages.mockRejectedValueOnce(new Error("offline"));
    await giveUpLights(x ? [x] : []);
    // Tried again until it is gone, and then no more.
    await sendLights();
    await sendLights();
    expect(deleteMessages.mock.calls).toEqual([
      [5, [100]],
      [5, [100]],
    ]);
    const y = await db.files.get("y");
    expect(y?.light).toBeUndefined();
    expect(y && (await lightCopy(y))).toBeNull();
  });

  it("fall back to the original when the copy can't be read", async () => {
    const lost = photo("l", { light: { chatId: 5, messageId: 999, offset: 0, length: 10 } });
    expect(await lightCopy(lost)).toBeNull();
  });
});
