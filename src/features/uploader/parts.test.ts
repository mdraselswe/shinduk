// @vitest-environment node
import { describe, expect, it } from "vitest";
import { maxPartSize, partFileName, planParts } from "./parts";

const MiB = 1024 * 1024;

describe("planParts", () => {
  it("keeps small files whole", () => {
    expect(planParts(10, maxPartSize(false))).toEqual([{ index: 0, count: 1, start: 0, end: 10, size: 10 }]);
    expect(planParts(0, maxPartSize(false))).toHaveLength(1);
  });

  it("splits a 5 GiB file into 3 parts that cover every byte", () => {
    const size = 5 * 1024 * MiB;
    const limit = maxPartSize(false);
    const parts = planParts(size, limit);
    expect(parts).toHaveLength(3);
    expect(parts[0]?.start).toBe(0);
    expect(parts.at(-1)?.end).toBe(size);
    for (const [i, p] of parts.entries()) {
      expect(p.size).toBeLessThanOrEqual(limit);
      if (i > 0) expect(p.start).toBe(parts[i - 1]?.end);
    }
  });

  it("uses fewer parts with Premium", () => {
    expect(planParts(5 * 1024 * MiB, maxPartSize(true))).toHaveLength(2);
  });

  it("names parts", () => {
    expect(partFileName("a.mkv", { index: 1, count: 3 })).toBe("a.mkv.part2of3");
    expect(partFileName("a.mkv", { index: 0, count: 1 })).toBe("a.mkv");
  });
});
