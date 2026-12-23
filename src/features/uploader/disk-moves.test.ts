// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getMeta, libraryDb, META, type FileEntry } from "@/features/library";
import { followOnDisk, movedOnDisk } from "./disk-moves";

vi.mock("@/infrastructure/telegram", () => ({ telegram: () => ({}) }));
const { onDisk, folder } = vi.hoisted(() => ({
  onDisk: new Set<string>(),
  folder: { there: true, allowed: true },
}));
vi.mock("./sources", () => ({
  folderHandle: () => Promise.resolve(folder.there ? {} : null),
  fileFromSource: (_: string, path: string) =>
    folder.allowed ? Promise.resolve(onDisk.has(path) ? {} : null) : Promise.reject(new Error("permission")),
}));

const file = (path: string, patch: Partial<FileEntry> = {}): FileEntry => ({
  id: path,
  sourceId: "pc",
  path,
  name: path.split("/").at(-1) ?? path,
  size: 1,
  mime: "image/jpeg",
  kind: "photo",
  modifiedAt: 1,
  takenAt: null,
  date: 1,
  hash: "same",
  quick: "q",
  parts: [],
  vault: false,
  uploadedAt: 1,
  trashedAt: null,
  favorite: true,
  ...patch,
});
const all = () => true;

let user = 6600;
beforeEach(() => {
  libraryDb((user += 1));
  onDisk.clear();
  Object.assign(folder, { there: true, allowed: true });
  vi.stubGlobal("navigator", { userAgent: "Linux" });
});

describe("a file renamed on the PC", () => {
  it("is the same file at its new place, with its star", async () => {
    const db = libraryDb();
    await db.files.add(file("Trip/a.jpg"));
    onDisk.add("Trip/sunset.jpg");
    const was = await movedOnDisk("pc", "Trip/sunset.jpg", "same", all);
    expect(was?.id).toBe("Trip/a.jpg");
    if (was) await followOnDisk(was, "Trip/sunset.jpg", 5);
    expect(await db.files.toArray()).toMatchObject([
      { id: "Trip/a.jpg", path: "Trip/sunset.jpg", name: "sunset.jpg", modifiedAt: 5, favorite: true },
    ]);
    expect(await getMeta(META.captionEdits)).toEqual(["Trip/a.jpg"]);
  });

  it("is a second file when the first is still there, or can't be looked at", async () => {
    await libraryDb().files.add(file("a.jpg"));
    onDisk.add("a.jpg").add("copy.jpg");
    expect(await movedOnDisk("pc", "copy.jpg", "same", all)).toBeNull();
    onDisk.delete("a.jpg");
    folder.allowed = false;
    expect(await movedOnDisk("pc", "copy.jpg", "same", all)).toBeNull();
    folder.there = false;
    expect(await movedOnDisk("pc", "copy.jpg", "same", all)).toBeNull();
  });

  it("stays where it was put in Shinduk", async () => {
    const db = libraryDb();
    const put = file("Best/a.jpg", { originPath: "a.jpg" });
    await db.files.add(put);
    await followOnDisk(put, "b.jpg", 1);
    expect(await db.files.get(put.id)).toMatchObject({ path: "Best/a.jpg", originPath: "b.jpg" });
    expect(await getMeta(META.captionEdits)).toBeUndefined();
  });

  it("knows a change of capitals on Windows", async () => {
    vi.stubGlobal("navigator", { userAgent: "Windows NT 10.0" });
    await libraryDb().files.add(file("a.jpg"));
    onDisk.add("a.jpg");
    expect((await movedOnDisk("pc", "A.jpg", "same", all))?.id).toBe("a.jpg");
  });
});
