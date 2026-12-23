import { describe, expect, it } from "vitest";
import { monthFolder, readDrop } from "./inbox";

describe("readDrop", () => {
  const entry = (name: string) =>
    ({
      isFile: true,
      isDirectory: false,
      name,
      file: (ok: (f: File) => void) => ok(new File(["x"], name)),
    }) as unknown as FileSystemEntry;

  /** Like the browser: once the drop event is over, items answer nothing. */
  function dropped(names: string[], folder?: string) {
    let over = false;
    queueMicrotask(() => (over = true));
    const item = (name: string, kind: "file" | "directory") => ({
      kind: "file",
      webkitGetAsEntry: () => (over ? null : entry(name)),
      getAsFileSystemHandle: () =>
        Promise.resolve(over ? null : ({ kind, name } as unknown as FileSystemHandle)),
    });
    return [...names.map((n) => item(n, "file")), ...(folder ? [item(folder, "directory")] : [])];
  }

  it("takes loose files where the browser also has folder handles", async () => {
    const { folders, loose } = await readDrop(dropped(["a.jpg", "b.pdf"]));
    expect(folders).toEqual([]);
    expect(loose.map((l) => l.path)).toEqual(["a.jpg", "b.pdf"]);
  });

  it("takes both from a mixed drop, the folder as a folder", async () => {
    const { folders, loose } = await readDrop(dropped(["a.jpg"], "Trip"));
    expect(folders.map((f) => f.name)).toEqual(["Trip"]);
    expect(loose.map((l) => l.path)).toEqual(["a.jpg"]);
  });

  it("takes files where there are no handles at all", async () => {
    const { loose } = await readDrop([{ kind: "file", webkitGetAsEntry: () => entry("a.jpg") }]);
    expect(loose.map((l) => l.path)).toEqual(["a.jpg"]);
  });
});

describe("monthFolder", () => {
  it("uses the site time zone", () => {
    // 2026-01-31 20:00 UTC is already February in Dhaka (UTC+6).
    expect(monthFolder(Date.UTC(2026, 0, 31, 20), "Asia/Dhaka")).toBe("2026/02");
    expect(monthFolder(Date.UTC(2026, 0, 31, 20), "UTC")).toBe("2026/01");
  });
});
