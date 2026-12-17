// @vitest-environment node
import { describe, expect, it } from "vitest";
import { matchesFilters, onThisDay } from "./filters";

const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 18, 6); // 18 Dec 2026, noon in Dhaka

describe("matchesFilters", () => {
  const file = (ageDays: number, size: number) => ({ modifiedAt: now - ageDays * DAY, size });
  it("filters by age", () => {
    expect(matchesFilters(file(3, 1), { age: "week", size: "any" }, now)).toBe(true);
    expect(matchesFilters(file(10, 1), { age: "week", size: "any" }, now)).toBe(false);
    expect(matchesFilters(file(400, 1), { age: "older", size: "any" }, now)).toBe(true);
    expect(matchesFilters(file(100, 1), { age: "older", size: "any" }, now)).toBe(false);
  });
  it("filters by size", () => {
    expect(matchesFilters(file(1, 200 * 1024 ** 2), { age: "any", size: "100mb" }, now)).toBe(true);
    expect(matchesFilters(file(1, 5 * 1024 ** 2), { age: "any", size: "10mb" }, now)).toBe(false);
  });
});

describe("onThisDay", () => {
  it("finds earlier years on the same day, newest first", () => {
    const items = [
      { id: "a", modifiedAt: Date.UTC(2025, 11, 18, 6) },
      { id: "b", modifiedAt: Date.UTC(2023, 11, 18, 6) },
      { id: "c", modifiedAt: Date.UTC(2025, 11, 17, 6) },
      { id: "d", modifiedAt: Date.UTC(2026, 11, 18, 1) },
      { id: "e", modifiedAt: Date.UTC(2023, 11, 18, 8), takenAt: Date.UTC(2023, 11, 18, 8) },
    ];
    const memories = onThisDay(items, now, "Asia/Dhaka");
    expect(memories.map((m) => m.years)).toEqual([1, 3]);
    expect(memories[1]?.items.map((i) => i.id)).toEqual(["b", "e"]);
  });
});
