// @vitest-environment node
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { libraryDb, type QueueItem } from "@/features/library";
import { settleWait, wokeUp } from "./folder-sync";
import { scanFolderSource } from "./sources";

vi.mock("@/infrastructure/telegram", () => ({ telegram: () => ({}) }));

interface Entry {
  size: number;
  at?: number;
}
type Tree = { [name: string]: Tree | Entry | "closed" };
const isFile = (value: Tree | Entry): value is Entry => typeof value.size === "number";

function dirHandle(name: string, tree: Tree): FileSystemDirectoryHandle {
  return {
    kind: "directory",
    name,
    async *values() {
      for (const [child, value] of Object.entries(tree)) {
        if (value === "closed") {
          yield {
            kind: "directory",
            name: child,
            values: () => {
              throw new DOMException("no access", "NotAllowedError");
            },
          };
        } else if (isFile(value)) {
          yield {
            kind: "file",
            name: child,
            getFile: () =>
              Promise.resolve(
                new File([new Uint8Array(value.size)], child, { lastModified: value.at ?? 1000 }),
              ),
          };
        } else yield dirHandle(child, value);
      }
    },
  } as unknown as FileSystemDirectoryHandle;
}

let user = 5200;
async function library(tree: Tree) {
  user += 1;
  const db = libraryDb(user);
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
  vi.spyOn(db.handles, "get").mockResolvedValue({ sourceId: "pc", handle: dirHandle("Pictures", tree) });
  return db;
}

const waiting = (path: string, patch: Partial<QueueItem> = {}): QueueItem => ({
  id: path,
  sourceId: "pc",
  path,
  name: path,
  size: 5,
  lastModified: 1000,
  state: "queued",
  uploaded: 0,
  attempts: 0,
  error: null,
  createdAt: 0,
  updatedAt: 0,
  ...patch,
});

describe("looking through a folder again", () => {
  it("tries a file that failed earlier again, without anyone pressing Retry", async () => {
    const db = await library({ "a.jpg": { size: 5 }, "b.jpg": { size: 5 } });
    await db.queue.bulkPut([
      waiting("a.jpg", { state: "failed", attempts: 6, error: "odd", updatedAt: Date.now() - 2 * 3_600_000 }),
      // Failed just now: not again on every look.
      waiting("b.jpg", { state: "failed", attempts: 6, error: "odd", updatedAt: Date.now() }),
    ]);
    expect((await scanFolderSource("pc")).queued).toBe(1);
    expect(await db.queue.get("a.jpg")).toMatchObject({ state: "queued", attempts: 0, error: null });
    expect((await db.queue.get("b.jpg"))?.state).toBe("failed");
  });

  it("leaves a file that is still being written for the next look", async () => {
    const db = await library({ "copying.mp4": { size: 5, at: Date.now() }, "ready.jpg": { size: 5 } });
    const result = await scanFolderSource("pc");
    expect(result).toMatchObject({ queued: 1, settling: 1 });
    expect((await db.queue.toArray()).map((q) => q.path)).toEqual(["ready.jpg"]);
  });

  it("drops waiting files that are gone from the disk, and updates ones that changed", async () => {
    const db = await library({ "kept.jpg": { size: 9, at: 60_000 } });
    await db.queue.bulkPut([
      waiting("kept.jpg"),
      waiting("deleted.jpg"),
      waiting("sending.jpg", { state: "uploading" }),
    ]);
    await scanFolderSource("pc");
    expect((await db.queue.toArray()).map((q) => q.path).sort()).toEqual(["kept.jpg", "sending.jpg"]);
    expect(await db.queue.get("kept.jpg")).toMatchObject({ size: 9, lastModified: 60_000 });
  });

  it("goes past a folder it may not open, and forgets nothing because of it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const db = await library({ System: "closed", "a.jpg": { size: 5 } });
    await db.queue.put(waiting("System/x.jpg"));
    expect((await scanFolderSource("pc")).queued).toBe(1);
    expect(await db.queue.get("System/x.jpg")).toBeDefined();
  });
});

describe("two looks at once", () => {
  it("queue a new file only once", async () => {
    const db = await library({ "a.jpg": { size: 10 } });
    await Promise.all([scanFolderSource("pc"), scanFolderSource("pc")]);
    expect((await db.queue.toArray()).map((q) => q.path)).toEqual(["a.jpg"]);
  });
});

describe("settleWait", () => {
  it("chases a file that keeps being written less and less often", () => {
    expect([0, 1, 2, 3, 50].map(settleWait)).toEqual([10_000, 60_000, 300_000, 300_000, 300_000]);
  });
});

describe("wokeUp", () => {
  it("notices a computer that slept, not a slow timer", () => {
    expect(wokeUp(0, 30_000)).toBe(false);
    expect(wokeUp(0, 90_000)).toBe(false);
    expect(wokeUp(0, 3_600_000)).toBe(true);
  });
});
