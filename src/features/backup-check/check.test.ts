// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as library from "@/features/library";
import { getMeta, libraryDb, lostFiles, META, replaceLost, type FileEntry } from "@/features/library";
import { CHECK_EVERY_MS, checkBackup, checkRecord, isDue } from "./check";

const gone = new Set<number>();
const getDocuments = vi.fn((_chat: number, ids: number[]) =>
  Promise.resolve(ids.map((id) => (gone.has(id) ? null : { messageId: id }))),
);
vi.mock("@/infrastructure/telegram", () => ({ telegram: () => ({ getDocuments }) }));

const file = (n: number, patch: Partial<FileEntry> = {}): FileEntry => ({
  id: `f${String(n).padStart(4, "0")}`,
  sourceId: "pc",
  path: `${String(n)}.jpg`,
  name: `${String(n)}.jpg`,
  size: 1,
  mime: "image/jpeg",
  kind: "photo",
  modifiedAt: 1,
  takenAt: null,
  date: 1,
  hash: `h${String(n)}`,
  quick: `q${String(n)}`,
  parts: [{ chatId: 1, messageId: n, size: 1 }],
  vault: false,
  uploadedAt: 1,
  trashedAt: null,
  favorite: false,
  ...patch,
});

let user = 7200;
let db: ReturnType<typeof library.libraryDb>;
beforeEach(() => {
  user += 1;
  db = libraryDb(user);
  gone.clear();
  getDocuments.mockClear();
});
const check = (mayGoOn?: () => boolean) => checkBackup({ restMs: 0, ...(mayGoOn ? { mayGoOn } : {}) });

describe("a backup check", () => {
  it("asks for every file, 100 at a time, and finds the missing ones", async () => {
    await db.files.bulkPut(Array.from({ length: 250 }, (_, i) => file(i + 1)));
    // A split file is lost with any of its parts; a trashed one doesn't count.
    await db.files.put(file(300, { parts: [301, 302].map((m) => ({ chatId: 1, messageId: m, size: 1 })) }));
    await db.files.put(file(310, { trashedAt: 5 }));
    for (const id of [7, 302, 310]) gone.add(id);
    expect(await check()).toBe(2);
    expect((await lostFiles()).map((f) => f.id)).toEqual(["f0007", "f0300"]);
    expect((await checkRecord()).finished?.files).toBe(251);
    expect(getDocuments.mock.calls.every(([, ids]) => ids.length <= 100)).toBe(true);

    // There again (or sent again): the next check says so.
    gone.clear();
    expect(await check()).toBe(0);
    expect(await lostFiles()).toEqual([]);
  });

  it("carries on where it was cut off, and forgets nothing it found", async () => {
    await db.files.bulkPut(Array.from({ length: 250 }, (_, i) => file(i + 1)));
    gone.add(3);
    let looks = 0;
    expect(await check(() => (looks += 1) <= 1)).toBeNull();
    expect(await lostFiles()).toEqual([]);
    expect(isDue(await checkRecord(), Date.now())).toBe(true);
    getDocuments.mockClear();
    expect(await check()).toBe(1);
    expect(getDocuments.mock.calls.flatMap(([, ids]) => ids)).not.toContain(50);
  });

  it("never calls a file missing because Telegram couldn't be asked", async () => {
    await db.files.put(file(1));
    getDocuments.mockRejectedValueOnce(new Error("network"));
    await expect(check()).rejects.toThrow("network");
    expect(await lostFiles()).toEqual([]);
    getDocuments.mockResolvedValueOnce([]);
    await expect(check()).rejects.toThrow();
    expect(await lostFiles()).toEqual([]);
  });

  it("is due once a week", () => {
    const at = 1_000_000;
    expect(isDue({}, at)).toBe(true);
    expect(isDue({ finished: { at, files: 1 } }, at + CHECK_EVERY_MS - 1)).toBe(false);
    expect(isDue({ finished: { at, files: 1 } }, at + CHECK_EVERY_MS)).toBe(true);
  });
});

describe("a new copy of a lost file", () => {
  it("takes its place, with its album, favourite and thumbnail, under a new id", async () => {
    await db.files.put(file(1, { favorite: true, path: "Best/1.jpg", originPath: "1.jpg" }));
    await db.albums.put({ id: "a", name: "Eid", coverFileId: "f0001", createdAt: 1, updatedAt: 1 });
    await db.albumItems.put({ albumId: "a", fileId: "f0001", addedAt: 1 });
    await db.thumbs.put({ fileId: "f0001", blob: new Blob(["x"]), at: 1 });
    gone.add(1);
    await check();
    const parts = [{ chatId: 1, messageId: 99, size: 1 }];
    await replaceLost(await lostFiles(), { size: 1, hash: "h1", quick: "q1", parts, uploadedAt: 9 }, "new");
    expect(await db.files.toArray()).toMatchObject([
      { id: "new", favorite: true, path: "Best/1.jpg", originPath: "1.jpg", parts },
    ]);
    expect(await db.albumItems.toArray()).toEqual([{ albumId: "a", fileId: "new", addedAt: 1 }]);
    expect((await db.albums.get("a"))?.coverFileId).toBe("new");
    expect(await db.thumbs.toCollection().primaryKeys()).toEqual(["new"]);
    expect(await getMeta(META.deletedFiles)).toEqual(["f0001"]);
    expect(await lostFiles()).toEqual([]);
  });
});
