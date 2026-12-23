import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { libraryDb } from "./db";
import { fileListForTests as list, keysIn } from "./file-list";
import type { FileEntry } from "./types";

const file = (id: string, patch: Partial<FileEntry> = {}): FileEntry => ({
  id,
  sourceId: "s",
  path: `${id}.jpg`,
  name: `${id}.jpg`,
  size: 1,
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

const ids = () =>
  list
    .getState()
    .files.map((f) => f.id)
    .sort();

describe("keysIn", () => {
  it("lists single keys, and says null for a real range", () => {
    const one = (key: string) => ({ from: key, to: key, l: null, r: null });
    expect(keysIn({ ...one("b"), l: one("a"), r: one("c") })?.sort()).toEqual(["a", "b", "c"]);
    expect(keysIn({})).toEqual([]);
    expect(keysIn({ from: "a", to: "z" })).toBeNull();
    expect(keysIn({ ...one("b"), r: { from: Number.NEGATIVE_INFINITY, to: [[]] } })).toBeNull();
  });
});

describe("the library in memory", () => {
  let user = 7700;
  let stop: () => void = () => undefined;
  afterEach(() => {
    stop();
    list.close();
    vi.restoreAllMocks();
  });
  const start = async (files: FileEntry[]) => {
    user += 1;
    const db = libraryDb(user);
    await db.files.bulkPut(files);
    stop = list.subscribe(() => undefined);
    await vi.waitFor(() => expect(list.getState().loading).toBe(false));
    return db;
  };

  it("takes in adds, changes and deletions by reading only those files", async () => {
    const db = await start([file("a"), file("b"), file("c")]);
    expect(ids()).toEqual(["a", "b", "c"]);
    const whole = vi.spyOn(db.files, "toArray");
    await db.files.add(file("d"));
    await db.files.update("a", { favorite: true });
    await db.files.delete("b");
    await vi.waitFor(() => expect(ids()).toEqual(["a", "c", "d"]), { timeout: 3000 });
    expect(list.getState().files.find((f) => f.id === "a")?.favorite).toBe(true);
    expect(whole).not.toHaveBeenCalled();
  });

  it("reads everything again after a big write", async () => {
    const db = await start([file("a")]);
    await db.files.bulkPut(Array.from({ length: 80 }, (_, i) => file(`n${String(i)}`)));
    await vi.waitFor(() => expect(ids()).toHaveLength(81), { timeout: 3000 });
    await db.files.clear();
    await vi.waitFor(() => expect(ids()).toHaveLength(0), { timeout: 3000 });
  });

  it("shows nothing of another account", async () => {
    await start([file("a")]);
    user += 1;
    libraryDb(user);
    expect(list.getState().files).toEqual([]);
  });
});
