// @vitest-environment node
import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
import { libraryDb } from "./db";
import { replaceLost } from "./lost-files";
import { newVersion } from "./new-version";
import type { FileEntry } from "./types";

vi.mock("@/infrastructure/telegram", () => ({ telegram: () => ({}) }));

const file = (id: string, extra: Partial<FileEntry> = {}): FileEntry => ({
  id,
  sourceId: "pc",
  path: "a.jpg",
  name: "a.jpg",
  size: 1,
  mime: "image/jpeg",
  kind: "photo",
  modifiedAt: 1,
  takenAt: null,
  date: 1,
  hash: id,
  quick: id,
  parts: [{ chatId: 1, messageId: 1, size: 1 }],
  vault: false,
  uploadedAt: 1,
  trashedAt: null,
  favorite: false,
  ...extra,
});

it("an edited photo keeps its star, its albums and being their cover", async () => {
  const db = libraryDb(9301);
  await db.files.bulkPut([file("old", { favorite: true }), file("new")]);
  await db.albums.put({ id: "al", name: "Trip", coverFileId: "old", createdAt: 1, updatedAt: 1 });
  await db.albumItems.put({ albumId: "al", fileId: "old", addedAt: 3 });
  await newVersion(file("old"), "new", 50);
  expect(await db.files.get("old")).toMatchObject({ trashedAt: 50, replacedBy: "new" });
  expect(await db.files.get("new")).toMatchObject({ favorite: true, trashedAt: null });
  expect(await db.albumItems.toArray()).toEqual([{ albumId: "al", fileId: "new", addedAt: 3 }]);
  expect(await db.albums.get("al")).toMatchObject({ coverFileId: "new", updatedAt: 50 });
});

it("a lost file's new copy keeps its earlier versions", async () => {
  const db = libraryDb(9302);
  await db.files.bulkPut([file("now"), file("before", { trashedAt: 1, replacedBy: "now" })]);
  const { size, hash, quick, parts, uploadedAt } = file("copy");
  await replaceLost([file("now")], { size, hash, quick, parts, uploadedAt }, "copy");
  expect((await db.files.get("before"))?.replacedBy).toBe("copy");
});
