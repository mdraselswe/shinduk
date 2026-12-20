// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { libraryDb, type FileEntry } from "@/features/library";
import { deleteLocalFiles, findFreeable, type FreeOptions } from "./free-space";
import { fullHash } from "./hashing";

const gone = new Set<number>();
const getDocuments = vi.fn((_chat: number, ids: number[]) =>
  Promise.resolve(ids.map((id) => (gone.has(id) ? null : { messageId: id }))),
);
vi.mock("@/infrastructure/telegram", () => ({ telegram: () => ({ getDocuments }) }));

const disk = new Map<string, File>();
let mayWrite = true;
const root = {
  name: "Camera",
  getDirectoryHandle: (name: string) =>
    name === "2024" ? Promise.resolve(folder("2024/")) : Promise.reject(new Error("no such folder")),
  queryPermission: () => Promise.resolve(mayWrite ? "granted" : "prompt"),
  requestPermission: () => Promise.resolve(mayWrite ? "granted" : "denied"),
};
function folder(prefix: string) {
  return {
    getFileHandle: (name: string) => {
      const file = disk.get(prefix + name);
      return file
        ? Promise.resolve({ getFile: () => Promise.resolve(file) })
        : Promise.reject(new Error("gone"));
    },
    removeEntry: (name: string) => Promise.resolve(void disk.delete(prefix + name)),
  };
}
vi.mock("./sources", () => ({ folderHandle: () => Promise.resolve({ ...folder(""), ...root }) }));

let message = 0;
async function backedUp(path: string, patch: Partial<FileEntry> = {}) {
  const name = path.split("/").at(-1) ?? path;
  const file = new File([`content of ${path}`], name, { lastModified: 5 });
  disk.set(path, file);
  message += 1;
  const entry = {
    id: path,
    sourceId: "camera",
    path,
    name,
    size: file.size,
    hash: await fullHash(file),
    date: 1000,
    parts: [{ chatId: 1, messageId: message, size: file.size }],
    vault: false,
    trashedAt: null,
    favorite: false,
    ...patch,
  } as FileEntry;
  await libraryDb().files.put(entry);
  return entry;
}

let user = 9100;
beforeEach(() => {
  user += 1;
  libraryDb(user);
  disk.clear();
  gone.clear();
  mayWrite = true;
});
const all = { olderThan: null, keepFavorites: false, keepAlbums: false };
const paths = async (options: Partial<FreeOptions>) =>
  (await findFreeable("camera", { ...all, ...options })).map((f) => f.path).sort();

describe("freeing space", () => {
  it("offers only what is the same here, in the library and on Telegram", async () => {
    await backedUp("2024/safe.jpg");
    await backedUp("edited.jpg");
    disk.set("edited.jpg", new File(["content of edited.jpX"], "edited.jpg"));
    const lost = await backedUp("lost.jpg");
    gone.add(lost.parts[0]?.messageId ?? 0);
    await backedUp("trashed.jpg", { trashedAt: 1 });
    disk.set("new.jpg", new File(["not backed up"], "new.jpg"));
    expect(await paths({})).toEqual(["2024/safe.jpg"]);
  });

  it("offers nothing when Telegram can't be asked", async () => {
    await backedUp("a.jpg");
    getDocuments.mockRejectedValueOnce(new Error("offline"));
    await expect(findFreeable("camera", all)).rejects.toThrow("offline");
  });

  it("keeps favourites, albums and newer files when asked to", async () => {
    await backedUp("a.jpg");
    await backedUp("liked.jpg", { favorite: true });
    await backedUp("eid.jpg");
    await backedUp("new.jpg", { date: 9000 });
    await libraryDb().albumItems.put({ albumId: "x", fileId: "eid.jpg", addedAt: 1 });
    expect(await paths({})).toHaveLength(4);
    expect(await paths({ keepFavorites: true, keepAlbums: true, olderThan: 5000 })).toEqual(["a.jpg"]);
  });

  it("deletes after a yes, and skips what changed since the check", async () => {
    await backedUp("a.jpg");
    await backedUp("2024/b.jpg");
    const files = await findFreeable("camera", all);
    mayWrite = false;
    await expect(deleteLocalFiles("camera", files)).rejects.toThrow("permission");
    expect(disk.size).toBe(2);
    mayWrite = true;
    disk.set("a.jpg", new File(["content of a.jpX"], "a.jpg", { lastModified: 6 }));
    expect((await deleteLocalFiles("camera", files)).count).toBe(1);
    expect([...disk.keys()]).toEqual(["a.jpg"]);
  });
});
