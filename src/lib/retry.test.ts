import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { waitToRetry } from "./retry";

describe("waiting before another try", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const settled = async (work: Promise<void>, ms: number) => {
    let done = false;
    void work.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(ms);
    return done;
  };

  it("waits longer each time, and as long as the server asked", async () => {
    expect(await settled(waitToRetry(1), 1000)).toBe(true);
    expect(await settled(waitToRetry(3), 3900)).toBe(false);
    expect(await settled(waitToRetry(3), 4000)).toBe(true);
    expect(await settled(waitToRetry(1, undefined, 9), 9900)).toBe(false);
    expect(await settled(waitToRetry(1, undefined, 9), 10_000)).toBe(true);
  });

  it("goes on at once when the connection is back", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const waiting = waitToRetry(1);
    let done = false;
    void waiting.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(done).toBe(false);
    window.dispatchEvent(new Event("online"));
    await waiting;
  });

  it("stops when asked", async () => {
    const stop = new AbortController();
    const waiting = waitToRetry(5, stop.signal);
    stop.abort();
    await expect(waiting).rejects.toThrow();
  });
});
