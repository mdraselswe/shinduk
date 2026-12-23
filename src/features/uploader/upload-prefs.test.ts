import { describe, expect, it, vi } from "vitest";
import { holdReason, onPausedElsewhere, setUploadsPaused, uploadsPaused } from "./upload-prefs";

describe("the pause", () => {
  it("outlives a reload, and is heard in other tabs", () => {
    expect(uploadsPaused()).toBe(false);
    setUploadsPaused(true);
    expect(uploadsPaused()).toBe(true);
    const heard = vi.fn();
    const stop = onPausedElsewhere(heard);
    window.dispatchEvent(new StorageEvent("storage", { key: "shinduk.uploadsPaused" }));
    window.dispatchEvent(new StorageEvent("storage", { key: "something-else" }));
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    setUploadsPaused(false);
    expect(uploadsPaused()).toBe(false);
  });
});

describe("holdReason", () => {
  const prefs = { wifiOnly: true, chargingOnly: false, batterySaver: true };
  it("waits for Wi-Fi only on mobile data, and only when asked", () => {
    expect(holdReason(prefs, "cellular", null)).toBe("wifi");
    expect(holdReason(prefs, "wifi", null)).toBeNull();
    expect(holdReason(prefs, null, null)).toBeNull();
    expect(holdReason({ ...prefs, wifiOnly: false }, "cellular", null)).toBeNull();
  });
  it("waits for a charger only when asked, and only where the battery is known", () => {
    const only = { ...prefs, chargingOnly: true };
    expect(holdReason(only, "wifi", { level: 0.9, charging: false })).toBe("charger");
    expect(holdReason(only, "wifi", { level: 0.1, charging: true })).toBeNull();
    expect(holdReason(only, "wifi", null)).toBeNull();
    expect(holdReason(only, "cellular", { level: 0.9, charging: false })).toBe("wifi");
  });
  it("waits on a low battery that isn't charging", () => {
    expect(holdReason(prefs, "wifi", { level: 0.1, charging: false })).toBe("battery");
    expect(holdReason(prefs, "wifi", { level: 0.1, charging: true })).toBeNull();
    expect(holdReason(prefs, "wifi", { level: 0.5, charging: false })).toBeNull();
    expect(holdReason({ ...prefs, batterySaver: false }, "wifi", { level: 0.1, charging: false })).toBeNull();
  });
});
