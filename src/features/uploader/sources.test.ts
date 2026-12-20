// @vitest-environment node
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { getMeta, libraryDb, META, type QueueItem, type Source } from "@/features/library";
import { letGoOfStopped, removeSource, requeueBlocked } from "./sources";

const queued = (id: string, patch: Partial<QueueItem>): QueueItem => ({
  id,
  sourceId: "camera",
  path: id,
  name: id,
  size: 1,
  lastModified: 1,
  state: "failed",
  uploaded: 0,
  attempts: 3,
  error: "permission",
  createdAt: 0,
  updatedAt: 0,
  ...patch,
});

describe("folder access coming back", () => {
  it("puts files that failed for want of access back in the queue, and nothing else", async () => {
    const db = libraryDb(7001);
    await db.queue.bulkPut([
      queued("a", {}),
      queued("b", { error: "file-missing" }),
      queued("c", { error: "stalled" }),
      queued("d", { sourceId: "phone" }),
      queued("e", { state: "done", error: null }),
      queued("f", { state: "queued", attempts: 0 }),
    ]);
    expect(await requeueBlocked("camera")).toBe(3);
    const byId = Object.fromEntries(
      (await db.queue.toArray()).map((q) => [q.id, [q.state, q.error, q.attempts]]),
    );
    expect(byId).toEqual({
      a: ["queued", null, 0],
      b: ["queued", null, 0],
      c: ["failed", "stalled", 3],
      d: ["failed", "permission", 3],
      e: ["done", null, 3],
      f: ["queued", null, 0],
    });
  });
});

describe("stopping a folder's backup", () => {
  const source = (id: string, patch: Partial<Source> = {}): Source => ({
    id,
    kind: "folder",
    label: id,
    topicId: 1,
    createdAt: 1,
    lastScanAt: 1,
    autoSync: true,
    excludes: [],
    ...patch,
  });
  const handle = (sourceId: string) => ({
    sourceId,
    handle: { name: sourceId } as unknown as FileSystemDirectoryHandle,
  });

  it("marks the source, so its files keep their folder, and drops access and waiting files", async () => {
    const db = libraryDb(7002);
    await db.sources.bulkPut([source("pc"), source("other")]);
    await db.handles.bulkPut([handle("pc"), handle("other")]);
    await db.queue.bulkPut([queued("a", { sourceId: "pc" }), queued("b", { sourceId: "other" })]);
    await removeSource("pc");
    const stopped = await db.sources.get("pc");
    expect(stopped).toMatchObject({ label: "pc", autoSync: false });
    expect(stopped?.removedAt).toBe(stopped?.changedAt);
    expect(await db.handles.toCollection().primaryKeys()).toEqual(["other"]);
    expect((await db.queue.toArray()).map((q) => q.id)).toEqual(["b"]);
    expect(await getMeta(META.dirtySince)).toBeTruthy();
  });

  it("lets go of a folder stopped on another device, and only that one", async () => {
    const db = libraryDb(7003);
    await db.sources.bulkPut([source("pc", { removedAt: 5, autoSync: false }), source("other")]);
    await db.handles.bulkPut([handle("pc"), handle("other")]);
    await db.queue.bulkPut([queued("a", { sourceId: "pc" }), queued("b", { sourceId: "other" })]);
    await letGoOfStopped();
    expect(await db.handles.toCollection().primaryKeys()).toEqual(["other"]);
    expect((await db.queue.toArray()).map((q) => q.id)).toEqual(["b"]);
  });
});
