import { describe, expect, it } from "vitest";
import { distinct, isCut, overlap, regions, type Box } from "./regions";

describe("regions", () => {
  it("looks at a small picture once", () => {
    expect(regions(640, 480)).toEqual([[0, 0, 640, 480]]);
  });

  it("looks at a large picture whole and in four overlapping quarters", () => {
    const parts = regions(2000, 1000);
    expect(parts).toHaveLength(5);
    expect(parts[4]).toEqual([800, 400, 1200, 600]);
  });
});

describe("faces found in quarters", () => {
  it("leaves out one cut by a quarter's edge, not one at the picture's edge", () => {
    const quarter: Box = [0, 0, 1200, 600];
    expect(isCut([1150, 100, 50, 50], quarter, 2000, 1000)).toBe(true);
    expect(isCut([0, 100, 50, 50], quarter, 2000, 1000)).toBe(false);
  });

  it("counts a face found twice once, the surer box", () => {
    const faces = [
      { box: [10, 10, 100, 100] as Box, score: 0.7 },
      { box: [15, 12, 95, 100] as Box, score: 0.9 },
      { box: [400, 10, 100, 100] as Box, score: 0.8 },
    ];
    expect(distinct(faces).map((f) => f.score)).toEqual([0.9, 0.8]);
    expect(overlap([0, 0, 10, 10], [20, 20, 10, 10])).toBe(0);
  });
});
