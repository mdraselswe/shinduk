// @vitest-environment node
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { libraryDb, type QueueItem } from "@/features/library";
import { requeueBlocked } from "./sources";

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
