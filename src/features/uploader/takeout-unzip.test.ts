// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { makeZip } from "@/lib/zip.fixture";
import { takeoutFolderIn, TAKEOUT_FOLDER, unzipTakeout } from "./takeout-unzip";

vi.mock("./sources", () => ({
  isMediaFile: (name: string) => /\.(jpe?g|png|heic|mp4|mov)$/i.test(name),
}));

/** Just enough of a folder on disk: names, files and writing. */
class FakeDir {
  dirs = new Map<string, FakeDir>();
  files = new Map<string, Uint8Array>();
  constructor(public name: string) {}
  async getDirectoryHandle(name: string, options?: { create?: boolean }) {
    let dir = this.dirs.get(name);
    if (!dir && options?.create) this.dirs.set(name, (dir = new FakeDir(name)));
    if (!dir) throw new DOMException("missing", "NotFoundError");
    return dir;
  }
  async getFileHandle(name: string, options?: { create?: boolean }) {
    if (!this.files.has(name)) {
      if (!options?.create) throw new DOMException("missing", "NotFoundError");
      this.files.set(name, new Uint8Array(0));
    }
    return {
      getFile: async () => new File([(this.files.get(name) ?? new Uint8Array(0)) as BlobPart], name),
      createWritable: async () => {
        const chunks: Uint8Array[] = [];
        const stream = new WritableStream<Uint8Array>({
          write: (chunk) => void chunks.push(chunk),
          close: () => void this.files.set(name, new Uint8Array(Buffer.concat(chunks))),
        });
        return Object.assign(stream, { abort: async () => undefined });
      },
    };
  }
  async removeEntry(name: string) {
    this.files.delete(name);
  }
  read(path: string): string | undefined {
    const parts = path.split("/");
    const name = parts.pop() ?? "";
    const dir = parts.reduce<FakeDir | undefined>((d, part) => d?.dirs.get(part), this);
    const data = dir?.files.get(name);
    return data ? new TextDecoder().decode(data) : undefined;
  }
}

const text = (s: string) => new TextEncoder().encode(s);
const asHandle = (dir: FakeDir) => dir as unknown as FileSystemDirectoryHandle;
const asFile = async (blob: Promise<Blob>, name: string) => new File([await blob], name);

describe("unzipTakeout", () => {
  it("writes photos, videos and JSON from every part, and leaves out the rest", async () => {
    const one = await asFile(
      makeZip([
        { path: "Takeout/Google Photos/Photos from 2024/a.jpg", data: text("photo a") },
        { path: "Takeout/archive_browser.html", data: text("<html>") },
      ]),
      "takeout-001.zip",
    );
    const two = await asFile(
      makeZip([
        { path: "Takeout/Google Photos/Photos from 2024/a.jpg.json", data: text('{"a":1}'), deflate: true },
        { path: "../../evil/b.mp4", data: text("video b") },
      ]),
      "takeout-002.zip",
    );
    const root = new FakeDir("Pictures");
    const progress = vi.fn();
    const result = await unzipTakeout([one, two], asHandle(root), progress);
    expect(result).toEqual({ written: 3, kept: 0, leftOut: 1 });
    expect(root.read("Takeout/Google Photos/Photos from 2024/a.jpg")).toBe("photo a");
    expect(root.read("Takeout/Google Photos/Photos from 2024/a.jpg.json")).toBe('{"a":1}');
    expect(root.read("evil/b.mp4")).toBe("video b");
    expect(progress).toHaveBeenLastCalledWith({ done: 21, total: 21, part: 2, parts: 2 });

    // Again, after a stop: what is already there is kept.
    const again = await unzipTakeout([one, two], asHandle(root), vi.fn());
    expect(again).toEqual({ written: 0, kept: 3, leftOut: 1 });
  });

  it("stops when asked, without leaving a half-written file", async () => {
    const zip = await asFile(makeZip([{ path: "a.jpg", data: text("photo") }]), "t.zip");
    const root = new FakeDir("Pictures");
    const controller = new AbortController();
    controller.abort();
    await expect(unzipTakeout([zip], asHandle(root), vi.fn(), controller.signal)).rejects.toThrow();
    expect(root.files.size).toBe(0);
  });

  it("unpacks into its own folder", async () => {
    const root = new FakeDir("Pictures");
    const folder = await takeoutFolderIn(asHandle(root));
    expect(folder.name).toBe(TAKEOUT_FOLDER);
    expect(await takeoutFolderIn(folder)).toBe(folder);
  });
});
