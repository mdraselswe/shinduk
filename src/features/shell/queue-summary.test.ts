// @vitest-environment node
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { libraryDb, type QueueItem } from "@/features/library";
import { bytesLeft, summariseQueue } from "./queue-summary";

vi.mock("@/infrastructure/telegram", () => ({
  telegram: () => ({}),
  TgAuthError: class TgAuthError extends Error {},
}));

const item = (n: number, extra: Partial<QueueItem>): QueueItem => ({
  id: `q${String(n)}`,
  sourceId: "phone",
  path: `f${String(n)}.jpg`,
  name: `f${String(n)}.jpg`,
  size: 10,
  lastModified: 1,
  state: "queued",
  uploaded: 0,
  attempts: 0,
  error: null,
  createdAt: n,
  updatedAt: n,
  ...extra,
});

describe("the upload queue in numbers", () => {
  it("counts without reading the waiting files, and adds up what is left when asked", async () => {
    const { queue } = libraryDb(700);
    await queue.bulkPut([
      item(1, {}),
      item(2, { state: "uploading", uploaded: 4 }),
      item(3, { error: "permission" }),
      item(4, { state: "done" }),
      item(5, { state: "failed", error: "stalled" }),
    ]);
    const read = vi.fn((row: QueueItem) => row);
    queue.hook("reading", read);

    expect(await summariseQueue()).toEqual({ total: 5, finished: 1, pending: 3, blocked: 1, failed: 1 });
    expect(read).not.toHaveBeenCalled();
    expect(await bytesLeft()).toBe(26);
  });
});
