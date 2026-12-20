// @vitest-environment node
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { libraryDb, type QueueItem } from "@/features/library";
import { nextQueued, SMALL_FIRST_BYTES } from "./next-item";

let user = 700;
const item = (id: string, createdAt: number, extra: Partial<QueueItem> = {}): QueueItem => ({
  id,
  sourceId: "phone",
  path: id,
  name: id,
  size: 3_000_000,
  lastModified: 1,
  state: "queued",
  uploaded: 0,
  attempts: 0,
  error: null,
  createdAt,
  updatedAt: createdAt,
  ...extra,
});
const big = { size: SMALL_FIRST_BYTES + 1 };
const any = () => true;

async function queueOf(items: QueueItem[]) {
  user += 1;
  const { queue } = libraryDb(user);
  await queue.bulkPut(items);
  return queue;
}

describe("nextQueued", () => {
  it("takes the oldest small file first, then the oldest big one", async () => {
    const queue = await queueOf([
      item("video", 1, big),
      item("video-new", 2, big),
      item("photo-new", 5),
      item("photo-old", 3),
      item("sent", 0, { state: "done" }),
    ]);
    expect((await nextQueued(queue, any))?.id).toBe("photo-old");
    await queue.bulkDelete(["photo-old", "photo-new"]);
    expect((await nextQueued(queue, any))?.id).toBe("video");
    await queue.clear();
    expect(await nextQueued(queue, any)).toBeUndefined();
  });

  it("finds a small file behind many big ones added at the same moment", async () => {
    const videos = Array.from({ length: 1300 }, (_, i) => item(`v${String(i).padStart(4, "0")}`, 1, big));
    const queue = await queueOf([...videos, item("z-photo", 1)]);
    expect((await nextQueued(queue, any))?.id).toBe("z-photo");
    expect((await nextQueued(queue, (q) => q.id !== "z-photo"))?.id).toBe("v0000");
  });

  it("passes over files that are not ready", async () => {
    const closed = Array.from({ length: 60 }, (_, i) => item(`c${String(i)}`, i, { sourceId: "closed" }));
    const queue = await queueOf([...closed, item("open", 100)]);
    const ready = (q: QueueItem) => q.sourceId !== "closed";
    expect((await nextQueued(queue, ready))?.id).toBe("open");
    await queue.delete("open");
    expect(await nextQueued(queue, ready)).toBeUndefined();
  });
});
