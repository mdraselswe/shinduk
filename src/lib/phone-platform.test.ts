// @vitest-environment node
import { describe, expect, it } from "vitest";
import { phonePlatform } from "./phone-platform";

describe("phonePlatform", () => {
  it("knows iPhones, iPads (even dressed as a Mac) and Android phones", () => {
    expect(phonePlatform({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)" })).toBe(
      "ios",
    );
    expect(
      phonePlatform({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 5 }),
    ).toBe("ios");
    expect(phonePlatform({ userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9)" })).toBe("android");
  });

  it("treats computers as other", () => {
    expect(
      phonePlatform({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 0 }),
    ).toBe("other");
    expect(phonePlatform({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" })).toBe("other");
    expect(phonePlatform(undefined)).toBe("other");
  });
});
