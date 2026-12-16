// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  ancestors,
  baseName,
  extension,
  isInside,
  joinPath,
  listFolder,
  normalizePath,
  parentPath,
  uniqueName,
} from "./paths";

describe("paths", () => {
  it("normalises Windows and messy paths", () => {
    expect(normalizePath("C:\\Users\\me\\..\\Photos\\./a.jpg")).toBe("C:/Users/Photos/a.jpg");
    expect(normalizePath("/a//b/")).toBe("a/b");
    expect(joinPath("a", "", "b/c")).toBe("a/b/c");
  });

  it("splits names", () => {
    expect(parentPath("a/b/c.txt")).toBe("a/b");
    expect(parentPath("c.txt")).toBe("");
    expect(baseName("a/b/c.txt")).toBe("c.txt");
    expect(extension("x/photo.final.JPG")).toBe("jpg");
    expect(extension(".gitignore")).toBe("");
    expect(ancestors("a/b/c.txt")).toEqual(["a", "a/b"]);
  });

  it("checks containment without prefix false positives", () => {
    expect(isInside("Photos/a.jpg", "Photos")).toBe(true);
    expect(isInside("Photos2/a.jpg", "Photos")).toBe(false);
    expect(isInside("anything", "")).toBe(true);
  });

  it("lists direct children with recursive totals", () => {
    const items = [
      { path: "a.txt", size: 1, modifiedAt: 1 },
      { path: "Photos/2024/x.jpg", size: 10, modifiedAt: 5 },
      { path: "Photos/y.jpg", size: 20, modifiedAt: 3 },
      { path: "Docs/z.pdf", size: 5, modifiedAt: 2 },
    ];
    const root = listFolder(items, "");
    expect(root.files.map((f) => f.path)).toEqual(["a.txt"]);
    expect(root.folders).toEqual([
      { path: "Docs", name: "Docs", fileCount: 1, totalSize: 5, latest: 2 },
      { path: "Photos", name: "Photos", fileCount: 2, totalSize: 30, latest: 5 },
    ]);
    const photos = listFolder(items, "Photos");
    expect(photos.files.map((f) => f.path)).toEqual(["Photos/y.jpg"]);
    expect(photos.folders.map((f) => f.path)).toEqual(["Photos/2024"]);
  });

  it("makes unique names", () => {
    const taken = new Set(["a.jpg", "a (2).jpg", "README"]);
    expect(uniqueName("a.jpg", taken)).toBe("a (3).jpg");
    expect(uniqueName("README", taken)).toBe("README (2)");
    expect(uniqueName("b.jpg", taken)).toBe("b.jpg");
  });
});
