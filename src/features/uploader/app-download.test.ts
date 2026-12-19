import { describe, expect, it } from "vitest";
import { deviceOs, downloadUrl } from "./app-download";

describe("deviceOs", () => {
  it.each([
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36", "windows"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", "mac"],
    ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36", "linux"],
    ["Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36", "android"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", null],
    ["Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36", null],
  ])("%s", (ua, os) => {
    expect(deviceOs(ua)).toBe(os);
  });

  it("knows an iPad that says it is a Mac", () => {
    expect(deviceOs("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBeNull();
  });

  it("points at the newest release", () => {
    expect(downloadUrl("windows")).toMatch(/^https:\/\/.+\/latest\/download\/.+\.exe$/);
  });
});
