import { describe, expect, it } from "vitest";
import { decodeHeic, isHeic } from "./heic";

const withHead = (text: string) => new Blob([new Uint8Array([0, 0, 0, 24]), text, "rest"]);

describe("isHeic", () => {
  it("tells a HEIC photo by its first bytes, not by its name", async () => {
    expect(await isHeic(withHead("ftypheic"))).toBe(true);
    expect(await isHeic(withHead("ftypmif1"))).toBe(true);
    expect(await isHeic(withHead("ftypisom"))).toBe(false);
    expect(await isHeic(new Blob([new Uint8Array([0xff, 0xd8, 0xff])]))).toBe(false);
  });

  it("leaves other pictures alone", async () => {
    expect(await decodeHeic(new Blob(["not a photo at all"]))).toBeNull();
  });
});
