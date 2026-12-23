import { describe, expect, it, vi } from "vitest";
import { isStaleReference, onceMoreWhenStale, REFERENCE_LIFE_MS, Remembered } from "./remembered";

describe("Remembered", () => {
  it("forgets a message whose file reference may have run out", () => {
    const seen = new Remembered<string>(10);
    seen.set("a", "message", 0);
    expect(seen.get("a", REFERENCE_LIFE_MS - 1)).toBe("message");
    expect(seen.get("a", REFERENCE_LIFE_MS)).toBeUndefined();
  });

  it("keeps only the latest ones", () => {
    const seen = new Remembered<number>(2);
    for (const [key, n] of [
      ["a", 1],
      ["b", 2],
      ["a", 3],
      ["c", 4],
    ] as const)
      seen.set(key, n);
    expect([seen.get("a"), seen.get("b"), seen.get("c")]).toEqual([3, undefined, 4]);
  });
});

describe("onceMoreWhenStale", () => {
  const stale = new Error("FILE_REFERENCE_EXPIRED");

  it("reads the message again and gets the file", async () => {
    const use = vi.fn().mockRejectedValueOnce(stale).mockResolvedValue("file");
    const forget = vi.fn();
    await expect(onceMoreWhenStale(use, forget)).resolves.toBe("file");
    expect(forget).toHaveBeenCalledTimes(1);
  });

  it("never tries a third time", async () => {
    const use = vi.fn().mockRejectedValue(stale);
    await expect(onceMoreWhenStale(use, () => undefined)).rejects.toBe(stale);
    expect(use).toHaveBeenCalledTimes(2);
  });

  it("leaves other errors alone", async () => {
    const use = vi.fn().mockRejectedValue(new Error("Network"));
    await expect(onceMoreWhenStale(use, () => undefined)).rejects.toThrow("Network");
    expect(use).toHaveBeenCalledTimes(1);
    expect(isStaleReference(new Error("FLOOD_WAIT_5"))).toBe(false);
  });
});
