// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getMeta, libraryDb, META, setMeta, type FileEntry } from "@/features/library";
import { deleteForever } from "./library-actions";

const deleteMessages = vi.fn((_chat: number, _ids: number[]) => Promise.resolve());
const searchDocuments = vi.fn(() => Promise.resolve({ items: [], nextOffsetId: null }));
vi.mock("@/infrastructure/telegram", () => ({
  telegram: () => ({ deleteMessages, searchDocuments }),
}));
vi.mock("@/features/vault", () => ({ vaultKey: () => null }));

const file = (id: string, messageId: number, extra: Partial<FileEntry> = {}): FileEntry => ({
  id,
  sourceId: "pc",
  path: `${id}.jpg`,
  name: `${id}.jpg`,
  size: 10,
  mime: "image/jpeg",
  kind: "photo",
  modifiedAt: 1,
  takenAt: null,
  date: 1,
  hash: `h-${String(messageId)}`,
  quick: "",
  parts: [{ chatId: 1, messageId, size: 10 }],
  vault: false,
  uploadedAt: 1,
  trashedAt: 5,
  favorite: false,
  ...extra,
});

let user = 5300;
beforeEach(async () => {
  user += 1;
  libraryDb(user);
  vi.clearAllMocks();
  await setMeta(META.libraryChatId, 1);
  await setMeta(META.systemTopicId, 2);
});

describe("deleting for good", () => {
  it("keeps a Telegram message that another file still uses", async () => {
    await libraryDb().files.bulkPut([file("a", 7), file("copy", 7, { trashedAt: null }), file("b", 8)]);
    expect(await deleteForever(["a", "b"])).toEqual({ deleted: 2, kept: 1 });
    expect(deleteMessages.mock.calls).toEqual([[1, [8]]]);
    expect(await libraryDb().files.toCollection().primaryKeys()).toEqual(["copy"]);
    expect((await getMeta<string[]>(META.deletedFiles))?.sort()).toEqual(["a", "b"]);
  });

  it("deletes the message with its last file, and a file's album places", async () => {
    await libraryDb().files.bulkPut([file("a", 7), file("copy", 7)]);
    await libraryDb().albumItems.bulkPut([{ albumId: "x", fileId: "a", addedAt: 1 }]);
    await deleteForever(["a", "copy"]);
    expect(deleteMessages.mock.calls[0]?.[1]).toContain(7);
    expect(await libraryDb().albumItems.count()).toBe(0);
  });

  it("deletes nothing when the other devices can't be heard", async () => {
    await libraryDb().files.put(file("a", 7));
    searchDocuments.mockRejectedValueOnce(new Error("offline"));
    await expect(deleteForever(["a"])).rejects.toThrow("offline");
    expect(deleteMessages).not.toHaveBeenCalled();
    expect(await libraryDb().files.count()).toBe(1);
  });
});
