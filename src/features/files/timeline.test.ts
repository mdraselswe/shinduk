import { describe, expect, it } from "vitest";
import type { MonthGroup } from "@/features/library";
import { layoutTimeline, MONTH_HEADER, sectionAt, visibleMonths } from "./timeline";

const month = (key: string, count: number): MonthGroup<number> => ({
  key,
  year: Number(key.slice(0, 4)),
  month: Number(key.slice(5)),
  items: Array.from({ length: count }, (_, i) => i),
});
// 3 columns of 100px with 2px gaps: a row is 102px.
const layout = layoutTimeline([month("2026-12", 7), month("2026-11", 3000)], 304, { minTile: 90, gap: 2 });

describe("photo timeline", () => {
  it("places months one under the other", () => {
    expect(layout.columns).toBe(3);
    expect(layout.step).toBeCloseTo(102);
    expect(layout.sections[0]?.rows).toBe(3);
    expect(layout.sections[1]?.top).toBeCloseTo(layout.sections[0]?.height ?? 0);
    expect(layout.height).toBeGreaterThan(100_000);
  });

  it("never has fewer than three columns", () => {
    expect(layoutTimeline([month("2026-12", 1)], 200, { minTile: 120, gap: 2 }).columns).toBe(3);
  });

  it("finds the month at a position, clamped to the ends", () => {
    expect(sectionAt(layout, -50)?.key).toBe("2026-12");
    expect(sectionAt(layout, 900)?.key).toBe("2026-11");
    expect(sectionAt(layout, 1e9)?.key).toBe("2026-11");
  });

  it("draws only the rows in view", () => {
    const top = (layout.sections[1]?.top ?? 0) + MONTH_HEADER + 102 * 500;
    const [only, ...rest] = visibleMonths(layout, top, top + 800);
    expect(rest).toHaveLength(0);
    expect(only?.start).toBe(1500);
    expect(only?.items.length).toBeLessThanOrEqual(27);
    expect(only?.offset).toBeCloseTo(MONTH_HEADER + 102 * 500);
  });

  it("draws several months when they fit", () => {
    expect(visibleMonths(layout, 0, 1000).map((m) => m.section.key)).toEqual(["2026-12", "2026-11"]);
  });
});
