import { describe, expect, it } from "vitest";
import { mapLimit, yieldToMain } from "./concurrency";

describe("mapLimit", () => {
  it("keeps the order and never runs more than the limit at once", async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    const result = await mapLimit(
      [5, 1, 4, 2, 3, 0],
      2,
      async (n) => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, n));
        running -= 1;
        return n * 10;
      },
      (count) => done.push(count),
    );
    expect(result).toEqual([50, 10, 40, 20, 30, 0]);
    expect(peak).toBe(2);
    expect(done).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("handles an empty list", async () => {
    expect(await mapLimit([], 4, async () => 1)).toEqual([]);
  });

  it("passes a failure on", async () => {
    await expect(
      mapLimit([1, 2], 2, async (n) => {
        if (n === 2) throw new Error("unreadable");
        return n;
      }),
    ).rejects.toThrow("unreadable");
  });
});

describe("yieldToMain", () => {
  it("resolves", async () => {
    await expect(yieldToMain()).resolves.toBeUndefined();
  });
});
