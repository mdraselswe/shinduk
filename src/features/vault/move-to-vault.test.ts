// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { libraryDb, META, setMeta, vaultedKey, type FileEntry, type Source } from "@/features/library";
import { finishMoves, moveToVault, planMove } from "./move-to-vault";

const deleteForever = vi.fn((ids: readonly string[]) =>
  libraryDb()
    .files.bulkDelete([...ids])
    .then(() => ({ deleted: ids.length, kept: 0 })),
);
vi.mock("@/features/files", () => ({
  deleteForever: (ids: readonly string[]) => deleteForever(ids),
  fileAsFile: (entry: FileEntry, name: string) => Promise.resolve(new File([entry.id], name)),
}));
const revokeShare = vi.fn(() => Promise.resolve());
vi.mock("@/features/share", () => ({ revokeShare: () => revokeShare() }));
vi.mock("@/features/uploader", () => ({
  ensureDeviceSource: () => Promise.resolve({ id: "vault" }),
  uploadEngine: { kick: () => undefined, getSnapshot: () => ({ running: false }) },
  hashOffThread: async (copy: File) => `h-${await copy.text()}`,
}));
let unlocked = true;
vi.mock("./vault-store", () => ({ vaultKey: () => (unlocked ? {} : null) }));

const LIBRARY = 100;
const file = (id: string, patch: Partial<FileEntry> = {}): FileEntry => ({
  id,
  sourceId: "pc",
  path: `Photos/${id}.jpg`,
  name: `${id}.jpg`,
  size: 1,
  mime: "image/jpeg",
  kind: "photo",
  modifiedAt: 1,
  takenAt: null,
  date: 1,
  hash: `h-${id}`,
  quick: `q-${id}`,
  parts: [{ chatId: LIBRARY, messageId: id.length, size: 1 }],
  vault: false,
  uploadedAt: 1,
  trashedAt: null,
  favorite: false,
  ...patch,
});
const folder: Source = {
  id: "pc",
  kind: "folder",
  label: "Photos",
  topicId: 1,
  createdAt: 1,
  lastScanAt: null,
  autoSync: true,
  excludes: [],
};

let user = 8100;
beforeEach(async () => {
  user += 1;
  libraryDb(user);
  unlocked = true;
  deleteForever.mockClear();
  revokeShare.mockClear();
  await setMeta(META.libraryChatId, LIBRARY);
  await libraryDb().sources.put(folder);
});

describe("moving into the vault", () => {
  it("takes the copies with the same content along, and leaves out what can't move", async () => {
    const db = libraryDb();
    await db.files.bulkPut([
      file("a"),
      file("a2", { sourceId: "phone", hash: "h-a", trashedAt: 5 }),
      file("b"),
      file("v", { vault: true }),
      file("chat", { parts: [{ chatId: 555, messageId: 1, size: 1 }] }),
    ]);
    const entries = await db.files.bulkGet(["a", "b", "v", "chat"]);
    const plan = await planMove(entries.filter((f): f is FileEntry => !!f));
    expect(plan.groups.map((g) => g.map((f) => f.id))).toEqual([["a", "a2"], ["b"]]);
    expect(plan.left).toBe(2);
  });

  it("deletes the plain copies only once the vault copy is up", async () => {
    const db = libraryDb();
    await db.files.bulkPut([file("a"), file("a2", { sourceId: "pc", path: "Old/a.jpg", hash: "h-a" })]);
    await db.shares.put({
      id: "s1",
      fileIds: ["a"],
      name: "a.jpg",
      size: 1,
      url: "",
      ownerSecret: "x",
      createdAt: 1,
      expiresAt: Date.now() + 60_000,
      maxDownloads: null,
      hasPassword: false,
    });
    const a = await db.files.get("a");
    if (!a) throw new Error("missing");
    expect(await moveToVault(await planMove([a]), "Vault")).toEqual({ queued: 1, damaged: 0 });
    const [item] = await db.queue.toArray();
    expect(item?.moveFrom).toEqual(["a", "a2"]);
    expect(item?.sourceId).toBe("vault");

    // Not up yet: nothing goes.
    expect(await finishMoves()).toBe(0);
    expect(await db.files.count()).toBe(2);

    // Up: the plain copies go, the folder keeps them out, the link ends.
    await db.files.put(file("enc", { vault: true, sourceId: "vault", hash: null }));
    await db.queue.update(item?.id ?? "", { state: "done", fileId: "enc" });
    expect(await finishMoves()).toBe(2);
    expect(deleteForever).toHaveBeenCalledWith(["a", "a2"]);
    expect(revokeShare).toHaveBeenCalledTimes(1);
    const vaulted = (await db.sources.get("pc"))?.vaulted ?? [];
    expect(vaulted.sort()).toEqual([await vaultedKey("Photos/a.jpg"), await vaultedKey("Old/a.jpg")].sort());
    expect((await db.queue.get(item?.id ?? ""))?.moveFrom).toBeUndefined();
    // Once only.
    expect(await finishMoves()).toBe(0);
  });

  it("keeps the plain file when the vault copy never came", async () => {
    const db = libraryDb();
    await db.files.put(file("a"));
    const a = await db.files.get("a");
    if (!a) throw new Error("missing");
    await moveToVault(await planMove([a]), "Vault");
    const [item] = await db.queue.toArray();
    await db.queue.update(item?.id ?? "", { state: "done", fileId: "nowhere" });
    expect(await finishMoves()).toBe(0);
    expect(await db.files.get("a")).toBeDefined();
    expect(deleteForever).not.toHaveBeenCalled();
  });

  it("leaves a file alone when its download is not what was backed up", async () => {
    const db = libraryDb();
    // Another size, and the same size with other bytes.
    await db.files.bulkPut([file("a", { size: 9 }), file("b", { hash: "other" })]);
    const entries = (await db.files.toArray()).sort((x, y) => x.id.localeCompare(y.id));
    expect(await moveToVault(await planMove(entries), "Vault")).toEqual({ queued: 0, damaged: 2 });
    expect(await db.queue.count()).toBe(0);
  });

  it("needs the vault open", async () => {
    unlocked = false;
    await expect(moveToVault({ groups: [], left: 0 }, "Vault")).rejects.toThrow("vault-locked");
  });
});
