// @vitest-environment node
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getMeta,
  libraryDb,
  META,
  parseCaption,
  setMeta,
  type FileEntry,
  type Source,
} from "@/features/library";
import {
  canRenameFolder,
  captionFor,
  folderNameProblem,
  movedPath,
  renameFolder,
  syncCaptions,
} from "./rename-folder";

const editCaption = vi.fn<(chatId: number, messageId: number, caption: string) => Promise<void>>();
const renameTopic = vi.fn<() => Promise<void>>();

vi.mock("@/infrastructure/telegram", () => ({
  telegram: () => ({
    editCaption,
    renameTopic,
    listTopics: () => Promise.resolve([{ id: 9, title: "💻 Documents" }]),
  }),
}));

let user = 500;

async function library(kind: Source["kind"] = "device") {
  user += 1;
  const db = libraryDb(user);
  await db.sources.put({
    id: "s",
    kind,
    label: kind === "folder" ? "Documents" : "Phone",
    topicId: 9,
    createdAt: 0,
    lastScanAt: null,
    autoSync: false,
    excludes: [],
  });
  await setMeta(META.libraryChatId, 100);
  return db;
}

let message = 0;
function file(path: string, patch: Partial<FileEntry> = {}): FileEntry {
  message += 1;
  return {
    id: path,
    sourceId: "s",
    path,
    name: path.split("/").pop() ?? path,
    size: 10,
    mime: "image/jpeg",
    kind: "photo",
    modifiedAt: 1,
    takenAt: null,
    date: Date.UTC(2026, 11, 18),
    hash: "h",
    quick: "q",
    parts: [{ chatId: 100, messageId: message, size: 10 }],
    vault: false,
    uploadedAt: message,
    trashedAt: null,
    favorite: false,
    ...patch,
  };
}

afterEach(() => {
  editCaption.mockReset();
  renameTopic.mockReset();
});

describe("folder names", () => {
  it("refuses empty names, slashes and very long names", () => {
    expect(folderNameProblem("  ")).toBe("empty");
    expect(folderNameProblem("..")).toBe("empty");
    expect(folderNameProblem("a/b")).toBe("slash");
    expect(folderNameProblem("x".repeat(121))).toBe("long");
    expect(folderNameProblem("Cox's Bazar 2026")).toBeNull();
  });

  it("moves a path from one folder to another", () => {
    expect(movedPath("Trip/Day 1/a.jpg", "Trip", "Cox")).toBe("Cox/Day 1/a.jpg");
    expect(movedPath("A/Trip/a.jpg", "A/Trip", "A/Cox")).toBe("A/Cox/a.jpg");
  });

  it("renames only a PC folder's own name, never folders inside it", () => {
    expect(canRenameFolder({ kind: "folder" }, "")).toBe(true);
    expect(canRenameFolder({ kind: "folder" }, "Sub")).toBe(false);
    expect(canRenameFolder({ kind: "device" }, "Sub")).toBe(true);
    expect(canRenameFolder({ kind: "vault" }, "")).toBe(false);
  });
});

describe("renameFolder", () => {
  it("moves every file inside, queues their captions and writes the new path into them", async () => {
    const db = await library();
    await db.files.bulkPut([file("Trip/a.jpg"), file("Trip/Day 2/b.jpg"), file("Trips/c.jpg")]);
    editCaption.mockResolvedValue(undefined);

    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const to = await renameFolder("s", "Trip", "Cox's Bazar");
    // Edits are spaced out for Telegram's limits: let that time pass.
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(2000);
      expect(await getMeta<string[]>(META.captionEdits)).toEqual([]);
    });
    vi.useRealTimers();

    expect(to).toBe("Cox's Bazar");
    const paths = (await db.files.toArray()).map((f) => f.path).sort();
    expect(paths).toEqual(["Cox's Bazar/Day 2/b.jpg", "Cox's Bazar/a.jpg", "Trips/c.jpg"]);
    const written = editCaption.mock.calls.map(([, , caption]) => parseCaption(caption)?.p).sort();
    expect(written).toEqual(["Cox's Bazar/Day 2/b.jpg", "Cox's Bazar/a.jpg"]);
  });

  it("won't take the name of another folder that is already there", async () => {
    const db = await library();
    await db.files.bulkPut([file("A/a.jpg"), file("B/b.jpg")]);
    await expect(renameFolder("s", "A", "B")).rejects.toThrow("exists");
    expect((await db.files.get("A/a.jpg"))?.path).toBe("A/a.jpg");
  });

  it("renames a PC backup folder and its Telegram topic", async () => {
    const db = await library("folder");
    renameTopic.mockResolvedValue(undefined);
    await renameFolder("s", "", "Office papers");
    expect((await db.sources.get("s"))?.label).toBe("Office papers");
    await vi.waitFor(() => expect(renameTopic).toHaveBeenCalledWith(100, 9, "💻 Office papers"));
  });

  it("leaves a duplicate's shared message with the file that sent it", async () => {
    const db = await library();
    const first = file("Old/first.jpg");
    const copy = file("Trip/copy.jpg", { parts: first.parts, uploadedAt: first.uploadedAt + 5 });
    await db.files.bulkPut([first, copy]);
    await setMeta(META.captionEdits, [copy.id]);
    await syncCaptions();
    expect(editCaption).not.toHaveBeenCalled();
    expect(await getMeta<string[]>(META.captionEdits)).toEqual([]);
  });
});

describe("captionFor", () => {
  it("writes the same meta line the uploader does", () => {
    const meta = parseCaption(
      captionFor(file("Trip/a.jpg", { takenAt: 5, parts: [{ chatId: 1, messageId: 1, size: 5 }] }), 0),
    );
    expect(meta).toMatchObject({ id: "Trip/a.jpg", src: "s", p: "Trip/a.jpg", s: 10, t: 5, h: "h" });
    expect(meta?.pc).toBeUndefined();
  });
});
