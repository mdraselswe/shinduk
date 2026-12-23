// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getMeta, libraryDb, META, setMeta, type FileEntry, type Source } from "@/features/library";
import {
  canMoveIn,
  foldersOf,
  moveFiles,
  moveFolder,
  planFolderMove,
  planMove,
  renameFile,
  sharedSource,
  undoMove,
} from "./move-files";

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

describe("moving a whole folder", () => {
  it("keeps the folders inside it, and joins a folder of the same name", () => {
    const all = [
      file("Trip/a.jpg"),
      file("Trip/Day 1/b.jpg"),
      file("Trips/c.jpg"),
      file("2024/Trip/a.jpg"),
      file("Trip/old.jpg", { trashedAt: 5 }),
    ];
    expect(planFolderMove(all, "Trip", "2024").map((m) => m.to)).toEqual([
      "2024/Trip/a (2).jpg",
      "2024/Trip/Day 1/b.jpg",
    ]);
  });

  it("never goes into itself, and stays when it is there already", () => {
    const all = [file("Trip/a.jpg")];
    expect(() => planFolderMove(all, "Trip", "Trip/Day 1")).toThrow("inside-itself");
    expect(planFolderMove(all, "Trip", "")).toEqual([]);
  });

  it("moves, and comes back with Undo", async () => {
    const db = await library();
    await db.files.bulkAdd([file("Trip/a.jpg"), file("Trip/Day 1/b.jpg")]);
    const moved = await moveFolder("s", "Trip", "2024");
    expect((await db.files.toArray()).map((f) => f.path).sort()).toEqual([
      "2024/Trip/Day 1/b.jpg",
      "2024/Trip/a.jpg",
    ]);
    await undoMove("s", moved);
    expect((await db.files.toArray()).map((f) => f.path).sort()).toEqual(["Trip/Day 1/b.jpg", "Trip/a.jpg"]);
  });
});

describe("renameFile", () => {
  it("keeps the ending, and refuses a name that is taken", async () => {
    const db = await library();
    const bill = file("Home/bill.pdf");
    await db.files.bulkAdd([bill, file("Home/tax.pdf")]);
    await expect(renameFile(bill, "tax")).rejects.toThrow("exists");
    await expect(renameFile(bill, "a/b")).rejects.toThrow("slash");
    await renameFile(bill, "Power bill");
    expect(await db.files.get(bill.id)).toMatchObject({
      path: "Home/Power bill.pdf",
      name: "Power bill.pdf",
    });
    expect(await getMeta(META.captionEdits)).toEqual([bill.id]);
  });

  it("remembers where a PC folder's file is on the disk", async () => {
    const db = await library("folder");
    const bill = file("Home/bill.pdf");
    await db.files.add(bill);
    await renameFile(bill, "Power.pdf");
    expect(await db.files.get(bill.id)).toMatchObject({
      path: "Home/Power.pdf",
      originPath: "Home/bill.pdf",
    });
    expect(await getMeta(META.captionEdits)).toBeUndefined();
  });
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
  it("moves inside phone picks, PC folders and linked chats, never the vault", () => {
    expect(canMoveIn({ kind: "device" })).toBe(true);
    expect(canMoveIn({ kind: "linked" })).toBe(true);
    expect(canMoveIn({ kind: "vault" })).toBe(false);
    expect(canMoveIn({ kind: "folder" })).toBe(true);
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

  it("refuses the vault", async () => {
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
