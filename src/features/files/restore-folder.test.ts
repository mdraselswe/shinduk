// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FileEntry } from "@/features/library";
import { numbered, restoreFiles, safeName } from "./restore-folder";

const { content, sha } = vi.hoisted(() => ({
  content: new Map<string, string>(),
  sha: (text: string) => `sha(${text})`,
}));
vi.mock("./file-io", () => ({
  fileStream: (entry: FileEntry) => new Blob([content.get(entry.id) ?? ""]).stream(),
}));
vi.mock("@/features/uploader", () => ({
  hashOffThread: async (file: Blob) => sha(await file.text()),
  runningHash: () => {
    let text = "";
    return Promise.resolve({
      add: (_at: number, bytes: Uint8Array) => (text += new TextDecoder().decode(bytes)),
      end: () => sha(text),
    });
  },
}));

const missing = () => new DOMException("not there", "NotFoundError");

/** A folder on the disk: files are strings. */
class Dir {
  entries = new Map<string, Dir | string>();
  getDirectoryHandle(name: string, { create = false } = {}) {
    let dir = this.entries.get(name);
    if (!dir && create) this.entries.set(name, (dir = new Dir()));
    return dir instanceof Dir ? Promise.resolve(dir) : Promise.reject(missing());
  }
  getFileHandle(name: string, { create = false } = {}) {
    const there = this.entries.get(name);
    if (there instanceof Dir) return Promise.reject(new DOMException("a folder", "TypeMismatchError"));
    if (there === undefined && !create) return Promise.reject(missing());
    if (there === undefined) this.entries.set(name, "");
    return Promise.resolve({
      getFile: () => Promise.resolve(new File([this.entries.get(name) as string], name)),
      createWritable: () => {
        let text = "";
        return Promise.resolve({
          write: (bytes: Uint8Array) => Promise.resolve(void (text += new TextDecoder().decode(bytes))),
          close: () => Promise.resolve(void this.entries.set(name, text)),
          abort: () => Promise.resolve(),
        });
      },
    });
  }
  removeEntry(name: string) {
    this.entries.delete(name);
    return Promise.resolve();
  }
  list(prefix = ""): Record<string, string> {
    return Object.assign(
      {},
      ...[...this.entries].map(([name, inside]) =>
        inside instanceof Dir ? inside.list(`${prefix}${name}/`) : { [prefix + name]: inside },
      ),
    ) as Record<string, string>;
  }
}

let disk: Dir;
beforeEach(() => {
  disk = new Dir();
  content.clear();
});
const item = (path: string, text: string) => {
  content.set(path, text);
  const entry = { id: path, name: path, size: text.length, hash: sha(text) } as unknown as FileEntry;
  return { path, entry };
};
const restore = (items: ReturnType<typeof item>[], signal?: AbortSignal) =>
  restoreFiles(disk as unknown as FileSystemDirectoryHandle, items, signal ? { signal } : {});

describe("putting a folder back on the disk", () => {
  it("makes the folders again and writes every file", async () => {
    const result = await restore([item("a.txt", "one"), item("2024/Eid/b.txt", "two")]);
    expect(disk.list()).toEqual({ "a.txt": "one", "2024/Eid/b.txt": "two" });
    expect(result).toEqual({ written: 2, same: 0, renamed: 0, failed: [] });
  });

  it("never touches what is there: the same is left, anything else keeps its name", async () => {
    disk.entries.set("a.txt", "one");
    disk.entries.set("b.txt", "my new text");
    disk.entries.set("c", new Dir());
    const items = [item("a.txt", "one"), item("b.txt", "two"), item("c", "three")];
    expect(await restore(items)).toEqual({ written: 2, same: 1, renamed: 2, failed: [] });
    const after = { "a.txt": "one", "b.txt": "my new text", "b (2).txt": "two", "c (2)": "three" };
    expect(disk.list()).toEqual(after);
    // Started again: nothing is written twice.
    expect(await restore(items)).toEqual({ written: 0, same: 3, renamed: 0, failed: [] });
    expect(disk.list()).toEqual(after);
  });

  it("fills the empty file a cut-off restore left", async () => {
    disk.entries.set("a.txt", "");
    expect((await restore([item("a.txt", "one")])).renamed).toBe(0);
    expect(disk.list()).toEqual({ "a.txt": "one" });
  });

  it("leaves no file behind whose content isn't what was sent", async () => {
    const bad = item("a.txt", "one");
    content.set("a.txt", "onf");
    expect(await restore([bad, item("b.txt", "two")])).toMatchObject({ written: 1, failed: ["a.txt"] });
    expect(disk.list()).toEqual({ "b.txt": "two" });
  });

  it("stops when asked to", async () => {
    await expect(restore([item("a.txt", "one")], AbortSignal.abort())).rejects.toThrow();
    expect(disk.list()).toEqual({});
  });

  it("gives names every system takes", () => {
    expect(["a:b?.jpg", "plan. ", "con.txt", "..", "ঈদ ২০২৪.jpg"].map(safeName)).toEqual([
      "a_b_.jpg",
      "plan",
      "_con.txt",
      "_",
      "ঈদ ২০২৪.jpg",
    ]);
    expect(["a.tar.gz", ".env", "notes"].map((n) => numbered(n, 2))).toEqual([
      "a.tar (2).gz",
      ".env (2)",
      "notes (2)",
    ]);
  });
});
