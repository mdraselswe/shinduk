import { describe, expect, it } from "vitest";
import { site } from "@/config";
import { desktopVersion, isOlder, isSnoozed, updateUrl } from "./update";

describe("a newer version of the installed app", () => {
  it("reads the desktop app's version, and none from a browser", () => {
    const ua = (app: string) =>
      `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ${app}Chrome/150.0.0.0 Safari/537.36`;
    expect(desktopVersion(ua("Shinduk/0.4.0 "))).toBe("0.4.0");
    expect(desktopVersion(ua(""))).toBeNull();
  });

  it("compares versions as numbers", () => {
    expect(isOlder("0.9.0", "0.10.0")).toBe(true);
    expect(isOlder("0.5.0", "0.5.0")).toBe(false);
    expect(isOlder("1.0.0", "0.9.9")).toBe(false);
  });

  it("gives each device its own file", () => {
    expect(updateUrl("android")).toBe(`${site.apps.downloads}/Shinduk.apk`);
    expect(updateUrl("windows")).toBe(`${site.apps.downloads}/Shinduk-Setup.exe`);
    expect(updateUrl("mac")).toBe(`${site.apps.downloads}/Shinduk.dmg`);
    // AppImage or .deb: the person knows which.
    expect(updateUrl("linux")).toMatch(/\/releases\/latest$/);
  });

  it("stays away after Later, but not for a still newer version", () => {
    const snooze = { version: "6", until: 1000 };
    expect(isSnoozed(snooze, "6", 999)).toBe(true);
    expect(isSnoozed(snooze, "6", 1000)).toBe(false);
    expect(isSnoozed(snooze, "7", 999)).toBe(false);
    expect(isSnoozed(null, "6", 999)).toBe(false);
  });
});
