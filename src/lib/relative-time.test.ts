import { describe, expect, it } from "vitest";
import { pastParts, relativeParts } from "./relative-time";

const NOW = Date.UTC(2026, 11, 17, 12);

describe("relativeParts", () => {
  it("uses seconds, minutes, hours and days", () => {
    expect(relativeParts(NOW - 20_000, NOW)).toEqual({ value: -20, unit: "second" });
    expect(relativeParts(NOW - 5 * 60_000, NOW)).toEqual({ value: -5, unit: "minute" });
    expect(relativeParts(NOW - 3 * 3_600_000, NOW)).toEqual({ value: -3, unit: "hour" });
    expect(relativeParts(NOW + 2 * 86_400_000, NOW)).toEqual({ value: 2, unit: "day" });
  });
  it("never puts something that happened in the future", () => {
    expect(pastParts(NOW + 10_000, NOW)).toEqual({ value: 0, unit: "second" });
    expect(pastParts(NOW - 20_000, NOW)).toEqual({ value: -20, unit: "second" });
  });
  it("falls back to years", () => {
    expect(relativeParts(NOW - 3 * 365.25 * 86_400_000, NOW)).toEqual({ value: -3, unit: "year" });
  });
});
