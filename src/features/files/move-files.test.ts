// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getMeta, libraryDb, META, setMeta, type FileEntry, type Source } from "@/features/library";
import { canMoveIn, foldersOf, moveFiles, planMove, sharedSource, undoMove } from "./move-files";

vi.mock("@/infrastructure/telegram", () => ({ telegram: () => ({}) }));

let user = 1700;
async function library(kind: Source["kind"] = "device") {
  user += 1;
  const db = libraryDb(user);
  await db.sources.put({
    id: "s",
    kind,
    label: "Phone",
    topicId: 9,
    createdAt: 0,
    lastScanAt: null,
    autoSync: false,
    excludes: [],
  });
  await setMeta(META.libraryChatId, 100);
  return db;
}

const file = (path: string, patch: Partial<FileEntry> = {}): FileEntry => ({
  id: path,
  sourceId: "s",
  path,
  name: path.split("/").pop() ?? path,
  size: 10,
  mime: "image/jpeg",
  kind: "photo",
  modifiedAt: 1,
  takenAt: null,
  date: 1,
  hash: "h",
  quick: `q-${path}`,
  parts: [{ chatId: 100, messageId: 1, size: 10 }],
  vault: false,
  uploadedAt: 1,
  trashedAt: null,
  favorite: false,
  ...patch,
});

beforeEach(() => {
  user += 1;
});

describe("planMove", () => {
  it("numbers names already used in the folder, also among the moved files", () => {
    const plan = planMove(
      [
        { id: "1", path: "a/x.jpg" },
        { id: "2", path: "b/x.jpg" },
        { id: "3", path: "Trip/y.jpg" },
      ],
      [{ path: "Trip/x.jpg" }],
      "Trip",
    );
    expect(plan).toEqual([
      { id: "1", from: "a/x.jpg", to: "Trip/x (2).jpg" },
      { id: "2", from: "b/x.jpg", to: "Trip/x (3).jpg" },
    ]);
  });

  it("moves to the top folder", () => {
    expect(planMove([{ id: "1", path: "a/b/x.pdf" }], [], "")).toEqual([
      { id: "1", from: "a/b/x.pdf", to: "x.pdf" },
    ]);
  });
});

describe("rules", () => {
  it("moves inside phone picks and linked chats, never the vault or a PC folder (yet)", () => {
    expect(canMoveIn({ kind: "device" })).toBe(true);
    expect(canMoveIn({ kind: "linked" })).toBe(true);
    expect(canMoveIn({ kind: "vault" })).toBe(false);
    expect(canMoveIn({ kind: "folder" })).toBe(false);
    expect(canMoveIn(undefined)).toBe(false);
  });

  it("needs one source and no vault file", () => {
    expect(
      sharedSource([
        { sourceId: "a", vault: false },
        { sourceId: "a", vault: false },
      ]),
    ).toBe("a");
    expect(
      sharedSource([
        { sourceId: "a", vault: false },
        { sourceId: "b", vault: false },
      ]),
    ).toBeNull();
    expect(sharedSource([{ sourceId: "a", vault: true }])).toBeNull();
    expect(sharedSource([])).toBeNull();
  });

  it("lists every folder, parents too", () => {
    expect(foldersOf([{ path: "a/b/c.jpg" }, { path: "d.jpg" }, { path: "e/f.jpg" }])).toEqual([
      "",
      "a",
      "a/b",
      "e",
    ]);
  });
});

describe("moveFiles", () => {
  it("changes only the index path, then undo puts it back", async () => {
    const db = await library();
    await db.files.bulkPut([file("2026/a.jpg"), file("2026/b.jpg"), file("Trip/a.jpg")]);
    const moved = await moveFiles("s", ["2026/a.jpg"], "Trip");
    expect(moved).toEqual([{ id: "2026/a.jpg", from: "2026/a.jpg", to: "Trip/a (2).jpg" }]);
    const after = await db.files.get("2026/a.jpg");
    expect(after?.path).toBe("Trip/a (2).jpg");
    expect(after?.name).toBe("a (2).jpg");
    expect(after?.parts).toEqual(file("x").parts);
    expect(await getMeta(META.dirtySince)).toBeTruthy();

    await undoMove("s", moved);
    expect((await db.files.get("2026/a.jpg"))?.path).toBe("2026/a.jpg");
    expect((await db.files.get("2026/a.jpg"))?.name).toBe("a.jpg");
  });

  it("undo numbers the old name when something took it since", async () => {
    const db = await library();
    await db.files.bulkPut([file("A/x.jpg")]);
    const moved = await moveFiles("s", ["A/x.jpg"], "B");
    await db.files.put(file("A/x.jpg-new", { path: "A/x.jpg" }));
    await undoMove("s", moved);
    expect((await db.files.get("A/x.jpg"))?.path).toBe("A/x (2).jpg");
  });

  it("refuses the vault and PC folders", async () => {
    const db = await library("vault");
    await db.files.put(file("a.jpg", { vault: true }));
    await expect(moveFiles("s", ["a.jpg"], "B")).rejects.toThrow("not-allowed");
    expect((await db.files.get("a.jpg"))?.path).toBe("a.jpg");
  });

  it("leaves files already in that folder alone", async () => {
    const db = await library();
    await db.files.bulkPut([file("T/a.jpg")]);
    expect(await moveFiles("s", ["T/a.jpg"], "T")).toEqual([]);
  });
});
