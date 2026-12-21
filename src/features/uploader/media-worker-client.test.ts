// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HASH_SILENCE_MS,
  PHOTOS_PER_WORKER,
  THUMB_LIMIT_MS,
  hashOffThread,
  imageInfoOffThread,
  resetMediaWorker,
} from "./media-worker-client";

/** A worker that starts but never answers, like one a phone killed for memory. */
class SilentWorker {
  static made = 0;
  terminated = false;
  constructor() {
    SilentWorker.made += 1;
  }
  addEventListener() {}
  postMessage() {}
  terminate() {
    this.terminated = true;
  }
}

/** A worker that answers when told to, to see when it is closed. */
class SlowWorker {
  static all: SlowWorker[] = [];
  terminated = false;
  jobs: number[] = [];
  private listen: (event: { data: unknown }) => void = () => undefined;
  constructor() {
    SlowWorker.all.push(this);
  }
  addEventListener(type: string, fn: (event: { data: unknown }) => void) {
    if (type === "message") this.listen = fn;
  }
  postMessage(message: { id: number }) {
    this.jobs.push(message.id);
  }
  answer() {
    for (const id of this.jobs.splice(0)) this.listen({ data: { id, type: "result", value: { width: id } } });
  }
  terminate() {
    this.terminated = true;
  }
}

describe("media worker", () => {
  afterEach(() => {
    resetMediaWorker();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("hashes on the page when the worker goes silent", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Worker", SilentWorker);
    const file = new Blob(["hello"]);
    const hash = hashOffThread(file);
    await vi.advanceTimersByTimeAsync(HASH_SILENCE_MS + 10);
    vi.useRealTimers();
    // SHA-256("hello"), base64url
    await expect(hash).resolves.toBe("LPJNul-wow4m6DsqxbninhsWHlwfp0JecwQzYpOLmCQ");
  });

  it("stops using a silent worker for later files", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Worker", SilentWorker);
    SilentWorker.made = 0;
    const first = hashOffThread(new Blob(["a"]));
    await vi.advanceTimersByTimeAsync(HASH_SILENCE_MS + 10);
    vi.useRealTimers();
    await first;
    await hashOffThread(new Blob(["b"]));
    expect(SilentWorker.made).toBe(1);
  });

  it("is replaced after some photos, and closes once its last job is done", async () => {
    vi.stubGlobal("Worker", SlowWorker);
    SlowWorker.all = [];
    const jobs = Array.from({ length: PHOTOS_PER_WORKER + 1 }, () => imageInfoOffThread(new Blob(["p"])));
    const [first, second] = SlowWorker.all;
    expect(SlowWorker.all).toHaveLength(2);
    expect(first?.terminated).toBe(false);
    first?.answer();
    expect(first?.terminated).toBe(true);
    expect(second?.terminated).toBe(false);
    second?.answer();
    expect(second?.terminated).toBe(false);
    expect((await Promise.all(jobs)).every((info) => info.width)).toBe(true);
  });

  it("gives up on a thumbnail that never comes", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Worker", SilentWorker);
    // createImageBitmap is missing here, so the page fallback finds nothing: no thumbnail, no hang.
    const info = imageInfoOffThread(new Blob(["not a photo"]));
    await vi.advanceTimersByTimeAsync(THUMB_LIMIT_MS + 10);
    await expect(info).resolves.toEqual({});
  });
});
