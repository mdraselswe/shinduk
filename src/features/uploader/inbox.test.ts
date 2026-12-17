import { describe, expect, it } from "vitest";
import { monthFolder } from "./inbox";

describe("monthFolder", () => {
  it("uses the site time zone", () => {
    // 2026-01-31 20:00 UTC is already February in Dhaka (UTC+6).
    expect(monthFolder(Date.UTC(2026, 0, 31, 20), "Asia/Dhaka")).toBe("2026/02");
    expect(monthFolder(Date.UTC(2026, 0, 31, 20), "UTC")).toBe("2026/01");
  });
});
