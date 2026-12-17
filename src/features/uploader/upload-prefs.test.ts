// @vitest-environment node
import { describe, expect, it } from "vitest";
import { pickNext, SMALL_FIRST_BYTES } from "./engine";
import { holdReason } from "./upload-prefs";

describe("holdReason", () => {
  const prefs = { wifiOnly: true, batterySaver: true };
  it("waits for Wi-Fi only on mobile data, and only when asked", () => {
    expect(holdReason(prefs, "cellular", null)).toBe("wifi");
    expect(holdReason(prefs, "wifi", null)).toBeNull();
    expect(holdReason(prefs, null, null)).toBeNull();
    expect(holdReason({ ...prefs, wifiOnly: false }, "cellular", null)).toBeNull();
  });
  it("waits on a low battery that isn't charging", () => {
    expect(holdReason(prefs, "wifi", { level: 0.1, charging: false })).toBe("battery");
    expect(holdReason(prefs, "wifi", { level: 0.1, charging: true })).toBeNull();
    expect(holdReason(prefs, "wifi", { level: 0.5, charging: false })).toBeNull();
    expect(holdReason({ ...prefs, batterySaver: false }, "wifi", { level: 0.1, charging: false })).toBeNull();
  });
});

describe("pickNext", () => {
  it("takes the oldest small file first, then the oldest big one", () => {
    const big = SMALL_FIRST_BYTES + 1;
    const queue = [
      { id: "video", size: big, createdAt: 1 },
      { id: "photo-new", size: 3_000_000, createdAt: 5 },
      { id: "photo-old", size: 2_000_000, createdAt: 3 },
    ];
    expect(pickNext(queue)?.id).toBe("photo-old");
    expect(pickNext(queue.filter((q) => !q.id.startsWith("photo")))?.id).toBe("video");
    expect(pickNext([])).toBeUndefined();
  });
});
