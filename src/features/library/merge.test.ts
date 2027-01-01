// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { changedNow } from "./changed";
import { getMeta, libraryDb, META, setMeta } from "./db";
import { mergeSnapshot } from "./library-service";
import { mergeTombstones, newerFileChanges, planAlbumMerge } from "./merge";
import type { AlbumEntry, AlbumTombstone, FileEntry, IndexSnapshot } from "./types";

vi.mock("@/infrastructure/telegram", () => ({ telegram: () => ({}) }));

const file = (id: string, extra: Partial<FileEntry> = {}): FileEntry => ({
  id,
  sourceId: "phone",
  path: `${id}.jpg`,
  name: `${id}.jpg`,
  size: 10,
  mime: "image/jpeg",
  kind: "photo",
  modifiedAt: 1,
  takenAt: null,
  date: 1,
  hash: null,
  quick: `q-${id}`,
  parts: [{ chatId: 1, messageId: 1, size: 10 }],
  vault: false,
  uploadedAt: 1,
  trashedAt: null,
  favorite: false,
  ...extra,
});
const album = (id: string, updatedAt: number, name = id): AlbumEntry => ({
  id,
  name,
  createdAt: 1,
  updatedAt,
});

const backup = (patch: Partial<IndexSnapshot>): IndexSnapshot => ({
  format: "shinduk-index",
  version: 1,
  exportedAt: 9,
  libraryChatId: 1,
  sources: [],
  files: [],
  vault: null,
  deviceId: "other",
  ...patch,
});

let user = 2500;
beforeEach(async () => {
  user += 1;
  libraryDb(user);
  await setMeta(META.libraryChatId, 1);
});

describe("newerFileChanges", () => {
  it("takes the other copy's folder, trash and favourite only when it changed later", () => {
    const here = file("a", { changedAt: 5 });
    const moved = file("a", { path: "Trip/a.jpg", changedAt: 6, favorite: true, parts: [] });
    expect(newerFileChanges(here, moved)).toEqual({
      path: "Trip/a.jpg",
      name: "a.jpg",
      originPath: undefined,
      trashedAt: null,
      favorite: true,
      changedAt: 6,
      changed: { place: 6, trash: 6, star: 6, date: 0 },
    });
    expect(newerFileChanges(here, file("a", { path: "Old/a.jpg", changedAt: 4 }))).toBeNull();
    expect(newerFileChanges(here, file("a", { path: "x.jpg" }))).toBeNull();
    expect(newerFileChanges(file("a"), file("a", { vault: true, changedAt: 9 }))).toBeNull();
  });

  it("keeps a date set here when an older app starred the file later", () => {
    const here = file("a", { takenAt: 50, date: 50, changedAt: 5, changed: { date: 5 } });
    const starred = file("a", { favorite: true, changedAt: 9 });
    const patch = newerFileChanges(here, starred);
    expect(patch).toMatchObject({ favorite: true, changed: { star: 9, date: 5 } });
    expect(patch).not.toHaveProperty("date");
  });

  it("takes the words read in it later, and nothing for a vault file", () => {
    const read = file("a", { text: "Rent 500", textAt: 7 });
    expect(newerFileChanges(file("a"), read)).toEqual({ text: "Rent 500", textAt: 7 });
    expect(newerFileChanges(file("a", { text: "Rent", textAt: 8 }), read)).toBeNull();
    expect(newerFileChanges(file("a", { vault: true }), { ...read, vault: true })).toBeNull();
    const moved = file("a", { ...read, path: "Trip/a.jpg", changedAt: 6 });
    expect(newerFileChanges(file("a"), moved)).toMatchObject({ path: "Trip/a.jpg", text: "Rent 500" });
  });
});

describe("planAlbumMerge", () => {
  it("lets the newer album win, with its items", () => {
    const plan = planAlbumMerge(
      { albums: [album("x", 5, "Mine"), album("y", 9, "Mine")], items: [], tombstones: [] },
      {
        albums: [album("x", 6, "Theirs"), album("y", 8, "Theirs"), album("z", 1)],
        items: [
          { albumId: "x", fileId: "f", addedAt: 6 },
          { albumId: "y", fileId: "g", addedAt: 8 },
        ],
      },
    );
    expect(plan.put.map((p) => [p.album.id, p.album.name, p.items.map((i) => i.fileId)])).toEqual([
      ["x", "Theirs", ["f"]],
      ["z", "z", []],
    ]);
    expect(plan.drop).toEqual([]);
  });

  it("keeps deleted albums deleted, unless changed after the deletion", () => {
    const plan = planAlbumMerge(
      { albums: [album("old", 3), album("edited", 20)], items: [], tombstones: [{ id: "gone", at: 10 }] },
      {
        albums: [album("gone", 4)],
        items: [],
        deleted: [
          { id: "old", at: 10 },
          { id: "edited", at: 10 },
        ],
      },
    );
    expect(plan.put).toEqual([]);
    expect(plan.drop).toEqual(["old"]);
    expect(plan.tombstones.map((t) => t.id).sort()).toEqual(["edited", "gone", "old"]);
  });

  it("merges tombstones keeping the later time", () => {
    expect(mergeTombstones([{ id: "a", at: 1 }], [{ id: "a", at: 3 }])).toEqual([{ id: "a", at: 3 }]);
  });
});

describe("mergeSnapshot with moves and albums", () => {
  it("takes the words another device read in a file", async () => {
    await libraryDb().files.put(file("a"));
    await mergeSnapshot(backup({ files: [file("a", { text: "Rent 500", textAt: 7 })] }));
    expect((await libraryDb().files.get("a"))?.text).toBe("Rent 500");
  });

  it("shows another device's newer move, never adding or losing a file", async () => {
    const db = libraryDb();
    await db.files.bulkPut([file("a", { changedAt: 1 }), file("b", { path: "Keep/b.jpg", changedAt: 50 })]);
    await mergeSnapshot(
      backup({
        files: [
          file("a", { path: "Trip/a.jpg", changedAt: 10 }),
          file("b", { path: "Elsewhere/b.jpg", changedAt: 20 }),
        ],
      }),
    );
    expect(await db.files.count()).toBe(2);
    expect((await db.files.get("a"))?.path).toBe("Trip/a.jpg");
    expect((await db.files.get("b"))?.path).toBe("Keep/b.jpg");
    expect(await getMeta(META.dirtySince)).toBeTruthy();
  });

  it("numbers a moved name that another file here already has", async () => {
    const db = libraryDb();
    await db.files.bulkPut([file("a"), file("c", { path: "Trip/a.jpg" })]);
    await mergeSnapshot(backup({ files: [file("a", { path: "Trip/a.jpg", changedAt: 10 })] }));
    expect((await db.files.get("a"))?.path).toBe("Trip/a (2).jpg");
    expect((await db.files.get("c"))?.path).toBe("Trip/a.jpg");
  });

  it("takes a newer trash and a newer restore", async () => {
    const db = libraryDb();
    await db.files.bulkPut([file("t"), file("r", { trashedAt: 4, changedAt: 4 })]);
    await mergeSnapshot(
      backup({
        files: [file("t", { trashedAt: 7, changedAt: 7 }), file("r", { trashedAt: null, changedAt: 8 })],
      }),
    );
    expect((await db.files.get("t"))?.trashedAt).toBe(7);
    expect((await db.files.get("r"))?.trashedAt).toBeNull();
  });

  it("deletes an album another device deleted, and never brings it back", async () => {
    const db = libraryDb();
    await db.albums.put(album("x", 5));
    await db.albumItems.put({ albumId: "x", fileId: "a", addedAt: 5 });
    await mergeSnapshot(backup({ albums: { albums: [], items: [], deleted: [{ id: "x", at: 6 }] } }));
    expect(await db.albums.count()).toBe(0);
    expect(await db.albumItems.count()).toBe(0);
    // An older backup that still has it doesn't bring it back.
    await mergeSnapshot(
      backup({ albums: { albums: [album("x", 5)], items: [{ albumId: "x", fileId: "a", addedAt: 5 }] } }),
    );
    expect(await db.albums.count()).toBe(0);
    expect((await getMeta<AlbumTombstone[]>(META.deletedAlbums))?.map((t) => t.id)).toEqual(["x"]);
  });

  it("takes a renamed album with its new items", async () => {
    const db = libraryDb();
    await db.files.bulkPut([file("a"), file("b")]);
    await db.albums.put(album("x", 5, "Trip"));
    await db.albumItems.put({ albumId: "x", fileId: "a", addedAt: 5 });
    await mergeSnapshot(
      backup({
        albums: {
          albums: [album("x", 9, "Cox's Bazar")],
          items: [{ albumId: "x", fileId: "b", addedAt: 9 }],
        },
      }),
    );
    expect((await db.albums.get("x"))?.name).toBe("Cox's Bazar");
    expect((await db.albumItems.toArray()).map((i) => i.fileId)).toEqual(["b"]);
    expect(await db.files.count()).toBe(2);
  });
});

describe("two devices changing the same thing while apart", () => {
  it("keeps a move from one and a star from the other", () => {
    const base = file("a");
    const here = { ...base, path: "Trip/a.jpg", ...changedNow(base, ["place"], 10) };
    const there = { ...base, favorite: true, ...changedNow(base, ["star"], 20) };
    expect(newerFileChanges(here, there)).toEqual({
      favorite: true,
      changedAt: 20,
      changed: { place: 10, trash: 0, star: 20, date: 0 },
    });
    expect(newerFileChanges(there, here)).toMatchObject({ path: "Trip/a.jpg", changedAt: 20 });
    const both = { ...here, ...newerFileChanges(here, there) };
    expect(newerFileChanges(both, there)).toBeNull();
  });

  it("takes an older app's one time for everything", () => {
    const here = { ...file("a"), ...changedNow(file("a"), ["star"], 10) };
    // It wrote changedAt only and left `changed` as it was.
    const there = { ...here, trashedAt: 30, changedAt: 30 };
    expect(newerFileChanges(here, there)).toMatchObject({ trashedAt: 30, changedAt: 30 });
  });

  it("learns where another device put the light copy", () => {
    const light = { chatId: 1, messageId: 2, offset: 0, length: 5 };
    expect(newerFileChanges(file("a"), file("a", { light }))).toEqual({ light });
    expect(newerFileChanges(file("a", { light }), file("a", { light }))).toBeNull();
  });

  const joined = (id: string, patch: Partial<AlbumEntry>): AlbumEntry => ({
    id,
    name: "Trip",
    createdAt: 1,
    updatedAt: 1,
    namedAt: 1,
    ...patch,
  });
  const item = (fileId: string, addedAt: number) => ({ albumId: "x", fileId, addedAt });

  it("joins an album: files from both, the later name, and what was taken out stays out", () => {
    const mine = {
      albums: [joined("x", { updatedAt: 9, removed: [{ fileId: "out", at: 9 }] })],
      items: [item("a", 1), item("mine", 8)],
      tombstones: [],
    };
    const theirs = {
      albums: [joined("x", { updatedAt: 7, name: "Cox's Bazar", namedAt: 7 })],
      items: [item("a", 1), item("out", 2), item("theirs", 7)],
    };
    const [put] = planAlbumMerge(mine, theirs).put;
    expect(put?.album).toMatchObject({ name: "Cox's Bazar", updatedAt: 9 });
    expect(put?.items.map((i) => i.fileId).sort()).toEqual(["a", "mine", "theirs"]);
    // And the other way round it comes to the same, after which nothing changes any more.
    const [other] = planAlbumMerge({ ...theirs, tombstones: [] }, mine).put;
    expect(other?.items.map((i) => i.fileId).sort()).toEqual(["a", "mine", "theirs"]);
    if (!put || !other) throw new Error("not joined");
    expect(
      planAlbumMerge(
        { albums: [put.album], items: put.items, tombstones: [] },
        { albums: [other.album], items: other.items },
      ).put,
    ).toEqual([]);
  });

  it("brings back a file put in again after it was taken out", () => {
    const [put] = planAlbumMerge(
      { albums: [joined("x", { removed: [{ fileId: "f", at: 5 }] })], items: [], tombstones: [] },
      { albums: [joined("x", { updatedAt: 6 })], items: [item("f", 6)] },
    ).put;
    expect(put?.items.map((i) => i.fileId)).toEqual(["f"]);
  });
});
