// @vitest-environment node
import { describe, expect, it } from "vitest";
import { compileExcludes, DEFAULT_EXCLUDES, parseExcludeText } from "./exclude";

describe("excludes", () => {
  const isExcluded = compileExcludes(DEFAULT_EXCLUDES);

  it("skips folders and junk files at any depth", () => {
    expect(isExcluded("project/node_modules/react/index.js")).toBe(true);
    expect(isExcluded("a/.git/HEAD")).toBe(true);
    expect(isExcluded("Photos/thumbs.db")).toBe(true);
    expect(isExcluded("Docs/~$report.docx")).toBe(true);
    expect(isExcluded("Downloads/movie.mkv.crdownload")).toBe(true);
  });

  it("keeps normal files", () => {
    expect(isExcluded("Photos/2024/IMG_0001.JPG")).toBe(false);
    expect(isExcluded("Docs/tmp-notes.txt")).toBe(false);
    expect(isExcluded("modules/node_modules_backup.zip")).toBe(false);
  });

  it("supports path rules with **", () => {
    const m = compileExcludes(["Photos/cache/**", "**/*.log"]);
    expect(m("Photos/cache/a/b.jpg")).toBe(true);
    expect(m("Photos/cached/a.jpg")).toBe(false);
    expect(m("x/y/z.log")).toBe(true);
  });

  it("parses textarea input", () => {
    expect(parseExcludeText("a\n\n# comment\n b \na")).toEqual(["a", "b"]);
  });
});
