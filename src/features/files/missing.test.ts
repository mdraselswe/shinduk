// @vitest-environment node
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { getMeta, libraryDb, META, type FileEntry } from "@/features/library";
import { missingOnTelegram } from "./file-io";
import { forgetMissing } from "./library-actions";

const getDocuments = vi.fn<(chatId: number, ids: number[]) => Promise<(object | null)[]>>();
const deleteMessages = vi.fn();
vi.mock("@/infrastructure/telegram", () => ({ telegram: () => ({ getDocuments, deleteMessages }) }));
vi.mock("@/features/vault", () => ({ vaultKey: () => null }));

const parts = [
  { chatId: 1, messageId: 5, size: 1 },
  { chatId: 1, messageId: 6, size: 1 },
];

describe("a file deleted for good on another device", () => {
  it("is missing only when every part is gone", async () => {
    getDocuments.mockResolvedValueOnce([null, null]);
    expect(await missingOnTelegram({ parts })).toBe(true);
    getDocuments.mockResolvedValueOnce([null, {}]);
    expect(await missingOnTelegram({ parts })).toBe(false);
    getDocuments.mockRejectedValueOnce(new Error("offline"));
    expect(await missingOnTelegram({ parts })).toBe(false);
  });

  it("leaves the list (and albums) without touching Telegram, and stays gone", async () => {
    const db = libraryDb(3100);
    const entry = { id: "x", sourceId: "s", path: "x.mp4", parts } as unknown as FileEntry;
    await db.files.put(entry);
    await db.albumItems.put({ albumId: "a", fileId: "x", addedAt: 1 });
    await forgetMissing(["x"]);
    expect(await db.files.count()).toBe(0);
    expect(await db.albumItems.count()).toBe(0);
    expect(await getMeta<string[]>(META.deletedFiles)).toEqual(["x"]);
    expect(deleteMessages).not.toHaveBeenCalled();
  });
});
