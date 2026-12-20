// @vitest-environment node
import { describe, expect, it } from "vitest";
import { holdReason } from "./upload-prefs";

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
