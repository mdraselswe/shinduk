import { describe, expect, it } from "vitest";
import { cleanPin, isPin, makeLock, waitAfter } from "./lock";

describe("app lock", () => {
  it("opens with its own PIN only, and keeps no PIN", async () => {
    const lock = await makeLock("2580", { after: "5" }, 1000);
    expect(await isPin(lock, "2580")).toBe(true);
    expect(await isPin(lock, "2581")).toBe(false);
    expect(JSON.stringify(lock)).not.toContain("2580");
    expect(lock).toMatchObject({ length: 4, after: "5" });
  });

  it("refuses a short PIN", async () => {
    await expect(makeLock("123", { after: "1" }, 1000)).rejects.toThrow("pin-short");
  });

  it("takes Bangla digits for the same PIN", () => {
    expect(cleanPin("১২ ৩৪a")).toBe("1234");
  });

  it("makes guessing slow", () => {
    expect(waitAfter(4)).toBe(0);
    expect(waitAfter(5)).toBe(30_000);
    expect(waitAfter(7)).toBe(120_000);
    expect(waitAfter(50)).toBe(3_600_000);
  });
});
