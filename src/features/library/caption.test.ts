// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildCaption, CAPTION_LIMIT, formatBytes, parseCaption } from "./caption";

const meta = { id: "f1", src: "s1", p: "Photos/2024/ছবি.jpg", s: 3_400_000, m: 1, t: 2, h: "abc" };

describe("caption", () => {
  it("round-trips metadata and stays readable", () => {
    const caption = buildCaption(meta, "12 Mar 2024");
    expect(caption.split("\n")[0]).toBe("📄 Photos/2024/ছবি.jpg");
    expect(caption).toContain("3.2 MB");
    expect(parseCaption(caption)).toEqual(meta);
  });

  it("fits very long paths into the limit", () => {
    const long = { ...meta, p: `${"very-long-folder-name/".repeat(60)}file.txt` };
    const caption = buildCaption(long, "today");
    expect(caption.length).toBeLessThanOrEqual(CAPTION_LIMIT);
    const parsed = parseCaption(caption);
    expect(parsed?.id).toBe("f1");
    expect(parsed?.p.endsWith("file.txt")).toBe(true);
  });

  it("shows parts and hides vault names", () => {
    expect(buildCaption({ ...meta, pi: 1, pc: 3 }, "d")).toContain("part 2/3");
    expect(buildCaption({ ...meta, e: 1 }, "d").startsWith("🔐 Vault file")).toBe(true);
  });

  it("ignores foreign captions", () => {
    expect(parseCaption("hello")).toBeNull();
    expect(parseCaption("sk1:!!!")).toBeNull();
    expect(parseCaption(undefined)).toBeNull();
  });

  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(25 * 1024 * 1024)).toBe("25 MB");
  });
});
