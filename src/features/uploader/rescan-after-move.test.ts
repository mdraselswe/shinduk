// @vitest-environment node
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { canMoveIn, deleteForever, moveFiles, undoMove } from "@/features/files";
import { libraryDb, mergeSnapshot, META, setMeta, type FileEntry } from "@/features/library";
import { scanFolderSource } from "./sources";

vi.mock("@/infrastructure/telegram", () => ({
  telegram: () => ({ deleteMessages: () => Promise.resolve() }),
}));

/** A folder on the PC, as the File System Access API hands it over. */
type Tree = { [name: string]: Tree | number };
function dirHandle(name: string, tree: Tree): FileSystemDirectoryHandle {
  return {
    kind: "directory",
    name,
    async *values() {
      for (const [child, value] of Object.entries(tree)) {
        if (typeof value === "number") {
          yield {
            kind: "file",
            name: child,
            getFile: () => Promise.resolve(new File([new Uint8Array(value)], child, { lastModified: 1000 })),
          };
        } else yield dirHandle(child, value);
      }
    },
  } as unknown as FileSystemDirectoryHandle;
}

const file = (path: string, size: number, patch: Partial<FileEntry> = {}): FileEntry => ({
  id: path,
  sourceId: "pc",
  path,
  name: path.split("/").pop() ?? path,
  size,
  mime: "image/jpeg",
  kind: "photo",
  modifiedAt: 1000,
  takenAt: null,
  date: 1000,
  hash: `h-${path}`,
  quick: `q-${path}`,
  parts: [{ chatId: 100, messageId: size, size }],
  vault: false,
  uploadedAt: 1,
  trashedAt: null,
  favorite: false,
  ...patch,
});

let user = 2100;
async function pcLibrary(tree: Tree) {
  user += 1;
  const db = libraryDb(user);
  await setMeta(META.libraryChatId, 100);
  await db.sources.put({
    id: "pc",
    kind: "folder",
    label: "Pictures",
    topicId: 9,
    createdAt: 0,
    lastScanAt: 1,
    autoSync: true,
    excludes: [],
  });
  const handle = dirHandle("Pictures", tree);
  vi.spyOn(db.handles, "get").mockResolvedValue({ sourceId: "pc", handle });
  return db;
}

describe("files deleted in Shinduk that are still on the PC", () => {
  it("one in the Trash is not sent again, until it changes on the PC", async () => {
    const db = await pcLibrary({ "a.jpg": 11, "b.jpg": 12 });
    await db.files.bulkPut([file("a.jpg", 11, { trashedAt: 5 }), file("b.jpg", 10, { trashedAt: 5 })]);
    await scanFolderSource("pc");
    // b.jpg is another size now: a new file.
    expect((await db.queue.toArray()).map((q) => q.path)).toEqual(["b.jpg"]);
  });

  it("one deleted for good is not sent again either, also after it was moved in Shinduk", async () => {
    const db = await pcLibrary({ "a.jpg": 11, "b.jpg": 12 });
    await db.files.bulkPut([
      file("a.jpg", 11, { trashedAt: 5 }),
      file("b.jpg", 12, { path: "Best/b.jpg", originPath: "b.jpg" }),
    ]);
    await deleteForever(["a.jpg", "b.jpg"]);
    expect(await db.files.count()).toBe(0);
    expect((await scanFolderSource("pc")).queued).toBe(0);
    // The index names no deleted file.
    expect(JSON.stringify((await db.sources.get("pc"))?.forgotten)).not.toContain("jpg");
  });

  it("one deleted for good on another device stays away too", async () => {
    const db = await pcLibrary({ "a.jpg": 11 });
    await db.files.put(file("a.jpg", 11));
    await mergeSnapshot({
      format: "shinduk-index",
      version: 1,
      exportedAt: 1,
      libraryChatId: 100,
      sources: [],
      files: [],
      vault: null,
      deleted: ["a.jpg"],
    });
    expect(await db.files.count()).toBe(0);
    expect((await scanFolderSource("pc")).queued).toBe(0);
  });

  it("an earlier version in the way doesn't keep a file out", async () => {
    const db = await pcLibrary({ "a.jpg": 11 });
    await db.files.put(file("a.jpg", 11, { trashedAt: 5, replacedBy: "newer" }));
    expect((await scanFolderSource("pc")).queued).toBe(1);
  });
});

describe("moving files of a PC folder", () => {
  it("is allowed", () => {
    expect(canMoveIn({ kind: "folder" })).toBe(true);
  });

  it("after a move, a rescan queues nothing", async () => {
    const db = await pcLibrary({ "a.jpg": 11, Trip: { "b.jpg": 12 } });
    await db.files.bulkPut([file("a.jpg", 11), file("Trip/b.jpg", 12)]);
    expect((await scanFolderSource("pc")).queued).toBe(0);

    await moveFiles("pc", ["a.jpg", "Trip/b.jpg"], "Best/2026");
    const moved = await db.files.get("a.jpg");
    expect(moved?.path).toBe("Best/2026/a.jpg");
    expect(moved?.originPath).toBe("a.jpg");

    const scan = await scanFolderSource("pc");
    expect(scan.queued).toBe(0);
    expect(scan.unchanged).toBe(2);
    expect(await db.queue.count()).toBe(0);
  });

  it("moved twice, it still knows where it is on the PC; moved home, it forgets", async () => {
    const db = await pcLibrary({ "a.jpg": 11 });
    await db.files.put(file("a.jpg", 11));
    await moveFiles("pc", ["a.jpg"], "One");
    await moveFiles("pc", ["a.jpg"], "Two");
    expect((await db.files.get("a.jpg"))?.originPath).toBe("a.jpg");
    expect((await scanFolderSource("pc")).queued).toBe(0);
    await moveFiles("pc", ["a.jpg"], "");
    const home = await db.files.get("a.jpg");
    expect(home?.path).toBe("a.jpg");
    expect(home?.originPath).toBeUndefined();
  });

  it("undo keeps the PC path too", async () => {
    const db = await pcLibrary({ "a.jpg": 11 });
    await db.files.put(file("a.jpg", 11));
    const moved = await moveFiles("pc", ["a.jpg"], "One");
    await undoMove("pc", moved);
    expect((await db.files.get("a.jpg"))?.path).toBe("a.jpg");
    expect((await scanFolderSource("pc")).queued).toBe(0);
  });

  it("a changed file on the PC is still sent again, replacing the moved one", async () => {
    const db = await pcLibrary({ "a.jpg": 99 });
    await db.files.put(file("a.jpg", 11));
    await moveFiles("pc", ["a.jpg"], "Best");
    const scan = await scanFolderSource("pc");
    expect(scan.queued).toBe(1);
    const [item] = await db.queue.toArray();
    expect(item?.path).toBe("a.jpg");
    expect(item?.replaces).toBe("a.jpg");
  });

  it("a new file on the PC where a moved file now sits in Shinduk is new, not unchanged", async () => {
    const db = await pcLibrary({ "a.jpg": 11, Best: { "a.jpg": 11 } });
    await db.files.put(file("a.jpg", 11));
    await moveFiles("pc", ["a.jpg"], "Best");
    // Best/a.jpg on the disk was never backed up: the moved entry is not it.
    const scan = await scanFolderSource("pc");
    expect(scan.queued).toBe(1);
    expect((await db.queue.toArray())[0]?.path).toBe("Best/a.jpg");
  });
});
