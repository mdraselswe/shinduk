// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSnapshot,
  getMeta,
  importSnapshot,
  libraryDb,
  mergeSnapshot,
  META,
  setMeta,
} from "@/features/library";
import type { FileEntry, IndexSnapshot } from "@/features/library";
import {
  addToAlbum,
  albumFiles,
  albumNameProblem,
  createAlbum,
  deleteAlbum,
  listAlbums,
  pickCover,
  removeFromAlbum,
  renameAlbum,
  restoreAlbumItems,
  setAlbumCover,
} from "./albums";

vi.mock("@/infrastructure/telegram", () => ({ telegram: () => ({}) }));

let user = 1300;
beforeEach(async () => {
  user += 1;
  libraryDb(user);
  await setMeta(META.libraryChatId, 1);
});

const file = (id: string, extra: Partial<FileEntry> = {}): FileEntry => ({
  id,
  sourceId: "s",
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

async function seed(...files: FileEntry[]) {
  await libraryDb().files.bulkPut(files);
}

describe("albumNameProblem", () => {
  it("needs a short, non-empty name", () => {
    expect(albumNameProblem("  ")).toBe("empty");
    expect(albumNameProblem("x".repeat(81))).toBe("long");
    expect(albumNameProblem("Trip")).toBeNull();
  });
});

describe("albums", () => {
  it("creates, renames and lists with count and cover", async () => {
    await seed(file("a", { date: 1 }), file("b", { date: 5 }));
    const id = await createAlbum("  Trip  ", ["a", "b", "a"]);
    await renameAlbum(id, "Cox's Bazar");
    const [summary] = await listAlbums();
    expect(summary?.album.name).toBe("Cox's Bazar");
    expect(summary?.count).toBe(2);
    expect(summary?.cover?.id).toBe("b");
    expect(await getMeta(META.dirtySince)).toBeTruthy();
  });

  it("never takes vault files", async () => {
    await seed(file("a"), file("v", { vault: true }));
    const id = await createAlbum("Mixed", ["a", "v", "missing"]);
    expect((await albumFiles(id)).map((f) => f.id)).toEqual(["a"]);
    expect(await addToAlbum(id, ["v"])).toBe(0);
    expect(await libraryDb().albumItems.count()).toBe(1);
  });

  it("adds only what is new", async () => {
    await seed(file("a"), file("b"));
    const id = await createAlbum("A", ["a"]);
    expect(await addToAlbum(id, ["a", "b"])).toBe(1);
    expect(await addToAlbum(id, ["a", "b"])).toBe(0);
  });

  it("hides trashed files and shows them again on restore", async () => {
    await seed(file("a"), file("b"));
    const id = await createAlbum("A", ["a", "b"]);
    await libraryDb().files.update("a", { trashedAt: 9 });
    expect((await albumFiles(id)).map((f) => f.id)).toEqual(["b"]);
    expect((await listAlbums())[0]?.count).toBe(1);
    await libraryDb().files.update("a", { trashedAt: null });
    expect((await albumFiles(id)).length).toBe(2);
  });

  it("removes from the album only, with undo", async () => {
    await seed(file("a"), file("b"));
    const id = await createAlbum("A", ["a", "b"]);
    await setAlbumCover(id, "a");
    const removed = await removeFromAlbum(id, ["a"]);
    expect(removed.map((i) => i.fileId)).toEqual(["a"]);
    expect(await libraryDb().files.count()).toBe(2);
    expect((await libraryDb().albums.get(id))?.coverFileId).toBeUndefined();
    await restoreAlbumItems(removed);
    expect((await albumFiles(id)).length).toBe(2);
  });

  it("deleting an album keeps every file", async () => {
    await seed(file("a"));
    const id = await createAlbum("A", ["a"]);
    await deleteAlbum(id);
    expect(await libraryDb().albums.count()).toBe(0);
    expect(await libraryDb().albumItems.count()).toBe(0);
    expect(await libraryDb().files.count()).toBe(1);
    // Other devices delete it too.
    expect((await getMeta<{ id: string }[]>(META.deletedAlbums))?.map((t) => t.id)).toEqual([id]);
  });

  it("picks the chosen cover, else the newest photo", () => {
    const files = [
      file("a", { date: 1 }),
      file("doc", { date: 9, kind: "document" }),
      file("b", { date: 5 }),
    ];
    expect(pickCover({}, files)?.id).toBe("b");
    expect(pickCover({ coverFileId: "a" }, files)?.id).toBe("a");
    expect(pickCover({ coverFileId: "gone" }, [])).toBeNull();
  });
});

describe("index snapshot", () => {
  it("carries albums and keeps version 1", async () => {
    await seed(file("a"));
    const id = await createAlbum("A", ["a"]);
    const snapshot = await buildSnapshot();
    expect(snapshot.version).toBe(1);
    expect(snapshot.albums?.albums.map((a) => a.id)).toEqual([id]);

    libraryDb((user += 1));
    await importSnapshot(snapshot);
    expect((await albumFiles(id)).map((f) => f.id)).toEqual(["a"]);
  });

  it("leaves albums out when there are none, and old snapshots import fine", async () => {
    await seed(file("a"));
    const snapshot = await buildSnapshot();
    expect(snapshot.albums).toBeUndefined();
    libraryDb((user += 1));
    await importSnapshot(snapshot);
    expect(await libraryDb().albums.count()).toBe(0);
  });

  it("merging another device's backup brings its albums", async () => {
    await seed(file("a"));
    const other: IndexSnapshot = {
      format: "shinduk-index",
      version: 1,
      exportedAt: 2,
      libraryChatId: 1,
      sources: [],
      files: [file("a"), file("b")],
      vault: null,
      deviceId: "zz",
      albums: {
        albums: [{ id: "al", name: "Theirs", createdAt: 1, updatedAt: 1 }],
        items: [
          { albumId: "al", fileId: "a", addedAt: 1 },
          { albumId: "al", fileId: "b", addedAt: 1 },
        ],
      },
    };
    await mergeSnapshot(other);
    expect((await albumFiles("al")).map((f) => f.id).sort()).toEqual(["a", "b"]);
  });
});
