// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as library from "@/features/library";
import { libraryDb, type Source } from "@/features/library";
import {
  addFolderSource,
  chooseFolders,
  folderContents,
  LOOSE_FILES,
  removeSource,
  scanFolderSource,
  takeFolder,
} from "./sources";

type Tree = { [name: string]: Tree | string };

/** A folder as the browser gives it, as far as the code uses one. */
class Dir {
  readonly kind = "directory";
  constructor(
    readonly name: string,
    readonly tree: Tree,
    readonly path: string,
  ) {}
  *values() {
    for (const [name, inside] of Object.entries(this.tree))
      yield typeof inside === "string"
        ? {
            kind: "file",
            name,
            getFile: () => Promise.resolve(new File([inside], name, { lastModified: 1000 })),
          }
        : new Dir(name, inside, `${this.path}/${name}`);
  }
  isSameEntry(other: Dir) {
    return Promise.resolve(other.path === this.path);
  }
  resolve(other: Dir) {
    if (other.path === this.path) return Promise.resolve([]);
    return Promise.resolve(
      other.path.startsWith(`${this.path}/`) ? other.path.slice(this.path.length + 1).split("/") : null,
    );
  }
}

const tree: Tree = {
  "note.txt": "n",
  Anna: { "a.jpg": "a" },
  Bela: { "b.jpg": "b", Old: { "o.jpg": "o" } },
  "#private": { "p.jpg": "p" },
  node_modules: { "x.js": "x" },
};
const root = new Dir("Photos", tree, "/Photos");
const inside = (...names: string[]) =>
  names.reduce<Dir>((dir, name) => new Dir(name, dir.tree[name] as Tree, `${dir.path}/${name}`), root);
const asHandle = (dir: Dir) => dir as unknown as FileSystemDirectoryHandle;

// The database can't keep the methods of the stand-ins above; a real browser keeps its own objects whole.
const { byPath } = vi.hoisted(() => ({ byPath: new Map<string, unknown>() }));
vi.mock("@/infrastructure/native", () => ({
  reviveFolder: (handle: { path: string }) => byPath.get(handle.path) ?? handle,
  forgetFolder: () => Promise.resolve(),
}));
vi.mock("@/features/library", async (importOriginal) => ({
  ...(await importOriginal<typeof library>()),
  markDirty: () => Promise.resolve(),
}));

let user = 7100;
let db: ReturnType<typeof libraryDb>;
beforeEach(() => {
  user += 1;
  db = libraryDb(user);
  const remember = (dir: Dir) => {
    byPath.set(dir.path, dir);
    for (const child of dir.values()) if (child instanceof Dir) remember(child);
  };
  remember(root);
});

const add = (dir: Dir) => addFolderSource(asHandle(dir), { autoSync: true });
const queued = async (source: Source) =>
  (await db.queue.where("sourceId").equals(source.id).toArray()).map((q) => q.path).sort();

describe("many folders at once", () => {
  it("lists the folders inside, without the ones that are never backed up", async () => {
    expect(await folderContents(asHandle(root))).toEqual({
      name: "Photos",
      folders: ["#private", "Anna", "Bela"],
      covered: [],
      loose: true,
    });
  });

  it("sends everything but what was left out, whatever its name looks like", async () => {
    const source = await add(root);
    await chooseFolders(source.id, ["#private", LOOSE_FILES]);
    await scanFolderSource(source.id);
    expect(await queued(source)).toEqual(["Anna/a.jpg", "Bela/b.jpg", "Bela/Old/o.jpg"].sort());
  });

  it("drops waiting files of a folder that is left out later", async () => {
    const source = await add(root);
    await scanFolderSource(source.id);
    await chooseFolders(source.id, ["Bela"]);
    await scanFolderSource(source.id);
    expect(await queued(source)).toEqual(["#private/p.jpg", "Anna/a.jpg", "note.txt"]);
  });

  it("doesn't take a folder twice that is already backed up on its own", async () => {
    const anna = await add(inside("Anna"));
    await scanFolderSource(anna.id);
    const parent = await add(root);
    expect((await folderContents(asHandle(root))).covered).toEqual(["Anna"]);
    await scanFolderSource(parent.id);
    expect(await queued(anna)).toEqual(["a.jpg"]);
    expect(await queued(parent)).not.toContain("Anna/a.jpg");
  });

  it("doesn't start on a folder by itself after its own backup was stopped", async () => {
    const anna = await add(inside("Anna"));
    const parent = await add(root);
    await removeSource(anna.id);
    await scanFolderSource(parent.id);
    expect((await db.sources.get(parent.id))?.skipFolders).toEqual(["Anna"]);
    expect(await queued(parent)).not.toContain("Anna/a.jpg");
  });

  it("knows a folder inside one that is backed up already, and takes it back in when it was left out", async () => {
    const parent = await add(root);
    await chooseFolders(parent.id, ["Bela", "Anna"]);
    const old = await add(inside("Bela", "Old"));
    expect(old.id).not.toBe(parent.id);
    expect((await add(inside("Bela"))).id).toBe(parent.id);
    expect((await db.sources.get(parent.id))?.skipFolders).toEqual(["Anna"]);
    expect(await db.sources.count()).toBe(2);
  });

  it("keeps to what was ticked when the folder is part of another one", async () => {
    const parent = await add(root);
    const { source, within } = await takeFolder(asHandle(inside("Bela")), [LOOSE_FILES]);
    expect([source.id, within]).toEqual([parent.id, true]);
    await scanFolderSource(parent.id);
    expect(await queued(parent)).toEqual(["#private/p.jpg", "Anna/a.jpg", "Bela/Old/o.jpg", "note.txt"]);
    // Chosen again as a whole: everything in it.
    await takeFolder(asHandle(inside("Bela")));
    await scanFolderSource(parent.id);
    expect(await queued(parent)).toContain("Bela/b.jpg");
  });
});
