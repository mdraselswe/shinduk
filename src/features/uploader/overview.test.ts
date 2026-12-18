// @vitest-environment node
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { libraryDb, type QueueItem, type QueueState } from "@/features/library";
import { loadQueueOverview, QUEUE_SHOWN } from "./overview";

vi.mock("@/infrastructure/telegram", () => ({
  telegram: () => ({}),
  TgAuthError: class TgAuthError extends Error {},
}));

let user = 500;
const item = (n: number, state: QueueState, extra: Partial<QueueItem> = {}): QueueItem => ({
  id: `q${String(n)}`,
  sourceId: "phone",
  path: `f${String(n)}.jpg`,
  name: `f${String(n)}.jpg`,
  size: 10,
  lastModified: 1,
  state,
  uploaded: 0,
  attempts: 0,
  error: null,
  createdAt: n,
  updatedAt: n,
  ...extra,
});

describe("loadQueueOverview", () => {
  it("counts every state but shows working, waiting, failed, then the latest finished", async () => {
    user += 1;
    const db = libraryDb(user);
    const done = Array.from({ length: 400 }, (_, i) => item(i, "done"));
    await db.queue.bulkPut([
      ...done,
      item(1000, "queued"),
      item(1001, "uploading"),
      item(1002, "failed", { error: "repick" }),
      item(1003, "failed", { error: "network" }),
      item(1004, "skipped"),
    ]);

    const overview = await loadQueueOverview();

    expect(overview.counts).toEqual({ waiting: 2, failed: 2, finished: 401 });
    expect(overview.lost).toBe(1);
    expect(overview.queue).toHaveLength(QUEUE_SHOWN);
    expect(overview.queue.slice(0, 4).map((q) => q.id)).toEqual(["q1001", "q1000", "q1003", "q1002"]);
    // The newest finished ones, newest first.
    expect(overview.queue.slice(4, 7).map((q) => q.id)).toEqual(["q1004", "q399", "q398"]);
  });

  it("is empty for an empty queue", async () => {
    user += 1;
    libraryDb(user);
    expect(await loadQueueOverview()).toEqual({
      sources: [],
      queue: [],
      counts: { waiting: 0, failed: 0, finished: 0 },
      lost: 0,
    });
  });
});
