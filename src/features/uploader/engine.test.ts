// @vitest-environment node
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as library from "@/features/library";
import { libraryDb, META, setMeta, type QueueItem } from "@/features/library";
import { READ_PHASE_MS, resumeText, sameMedia, STALL_MS, uploadEngine } from "./engine";
import { holdFile } from "./picked";

const sendDocument = vi.fn<(input: { signal?: AbortSignal }) => Promise<{ messageId: number }>>();

vi.mock("@/infrastructure/telegram", () => ({
  telegram: () => ({ sendDocument }),
  TgAuthError: class TgAuthError extends Error {
    code = "";
  },
}));
vi.mock("@/features/library", async (importOriginal) => ({
  ...(await importOriginal<typeof library>()),
  ensureSourceTopic: () => Promise.resolve(7),
  markDirty: () => Promise.resolve(),
  logActivity: () => Promise.resolve(),
}));
const { readMediaInfo } = vi.hoisted(() => ({
  readMediaInfo: vi.fn<() => Promise<object>>(() => Promise.resolve({})),
}));
vi.mock("./media-info", () => ({ readMediaInfo }));
vi.mock("./sources", () => ({
  fileFromSource: () => Promise.resolve(null),
  folderPermission: () => Promise.resolve("prompt"),
}));

let user = 1;

async function openLibrary() {
  user += 1;
  const db = libraryDb(user);
  await db.sources.put({
    id: "phone",
    kind: "device",
    label: "Phone",
    topicId: 7,
    createdAt: 0,
    lastScanAt: null,
    autoSync: false,
    excludes: [],
  });
  await setMeta(META.libraryChatId, 100);
  return db;
}

function item(name: string, patch: Partial<QueueItem> = {}): QueueItem {
  const blob = new File([`content of ${name}`], name, { lastModified: 1 });
  return {
    id: name,
    sourceId: "phone",
    path: name,
    name,
    size: blob.size,
    lastModified: 1,
    state: "queued",
    uploaded: 0,
    attempts: 0,
    error: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    blob,
    ...patch,
  };
}

async function states() {
  const list = await libraryDb().queue.toArray();
  return Object.fromEntries(list.map((q) => [q.id, q.state]));
}

let message = 0;
const uploaded = () => Promise.resolve({ messageId: (message += 1) });

afterEach(async () => {
  await vi.waitFor(() => expect(uploadEngine.getSnapshot().running).toBe(false));
  vi.useRealTimers();
  sendDocument.mockReset();
});

describe("upload engine", () => {
  it("uploads files added while the queue is already running", async () => {
    const db = await openLibrary();
    let release = () => undefined as void;
    sendDocument.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ messageId: 1 });
        }),
    );
    sendDocument.mockImplementation(uploaded);
    await db.queue.put(item("a.jpg"));
    uploadEngine.kick();
    await vi.waitFor(() => expect(sendDocument).toHaveBeenCalledTimes(1));

    // Added (and kicked) while a.jpg is still uploading.
    await db.queue.bulkPut([item("b.jpg"), item("c.jpg")]);
    uploadEngine.kick();
    release();

    await vi.waitFor(async () =>
      expect(await states()).toEqual({ "a.jpg": "done", "b.jpg": "done", "c.jpg": "done" }),
    );
  });

  it("lets a folder's files wait for access, not fail, when the browser forgot the folder", async () => {
    const db = await openLibrary();
    await db.sources.put({
      id: "camera",
      kind: "folder",
      label: "Camera",
      topicId: 8,
      createdAt: 0,
      lastScanAt: null,
      autoSync: false,
      excludes: [],
    });
    const { blob: _blob, ...rest } = item("IMG_1.jpg", { sourceId: "camera" });
    void _blob;
    await db.queue.put(rest);
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await db.queue.get("IMG_1.jpg"))?.error).toBe("permission"));
    // It waits for access instead of failing, and isn't tried again and again meanwhile.
    expect((await db.queue.get("IMG_1.jpg"))?.state).toBe("queued");
    expect((await db.queue.get("IMG_1.jpg"))?.attempts).toBe(0);
  });

  it("empties the whole queue on request", async () => {
    const db = await openLibrary();
    await db.queue.bulkPut([
      item("a.jpg", { state: "failed", error: "stalled" }),
      item("b.jpg", { error: "permission" }),
    ]);
    await uploadEngine.clearQueue();
    expect(await db.queue.count()).toBe(0);
  });

  it("cuts an upload that stops sending and tries it again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const db = await openLibrary();
    // First attempt: the phone slept and the call never answers, even when aborted.
    sendDocument.mockImplementationOnce(() => new Promise(() => undefined));
    sendDocument.mockImplementation(uploaded);
    await db.queue.put(item("video.mp4"));
    uploadEngine.kick();
    await vi.waitFor(() => expect(sendDocument).toHaveBeenCalledTimes(1));

    await vi.advanceTimersByTimeAsync(STALL_MS + 5000);
    await vi.waitFor(async () => expect((await states())["video.mp4"]).toBe("done"));
    expect(sendDocument).toHaveBeenCalledTimes(2);
    expect(sendDocument.mock.calls[0]?.[0].signal?.aborted).toBe(true);
  });

  it("tries a file again when reading it never finishes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const db = await openLibrary();
    sendDocument.mockImplementation(uploaded);
    readMediaInfo.mockImplementationOnce(() => new Promise(() => undefined));
    await db.queue.put(item("stuck.jpg"));
    uploadEngine.kick();
    await vi.waitFor(() => expect(readMediaInfo).toHaveBeenCalledTimes(1));

    await vi.advanceTimersByTimeAsync(READ_PHASE_MS + 1000);
    await vi.waitFor(async () => expect((await states())["stuck.jpg"]).toBe("done"));
    expect(readMediaInfo).toHaveBeenCalledTimes(2);
  });

  it("leaves an item another open tab is uploading, but takes one a closed tab left", async () => {
    const db = await openLibrary();
    sendDocument.mockImplementation(uploaded);
    await db.queue.bulkPut([
      item("busy.jpg", { state: "uploading", updatedAt: Date.now() }),
      item("left.jpg", { state: "uploading", updatedAt: Date.now() - 10 * 60_000 }),
    ]);
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["left.jpg"]).toBe("done"));
    expect((await states())["busy.jpg"]).toBe("uploading");
  });

  it("asks for a phone file again when the app closed before it was uploaded", async () => {
    const db = await openLibrary();
    // A big pick lived in memory only; after a restart there is no file to read.
    await db.queue.put(item("gone.mp4", { blob: undefined }));
    uploadEngine.kick();
    await vi.waitFor(async () =>
      expect(await db.queue.get("gone.mp4")).toMatchObject({ state: "failed", error: "repick" }),
    );
    expect(sendDocument).not.toHaveBeenCalled();
  });

  it("reads the file picked in this session, not the stored copy", async () => {
    const db = await openLibrary();
    sendDocument.mockImplementation(uploaded);
    // On an iPhone the stored copy can stop answering; the picked file is read instead.
    const stored = new File(["the stored copy"], "held.jpg", { lastModified: 1 });
    const picked = new File(["fresh"], "held.jpg", { lastModified: 1 });
    await db.queue.put(item("held.jpg", { blob: stored, size: picked.size }));
    holdFile("held.jpg", picked);
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["held.jpg"]).toBe("done"));
    expect((await db.files.toArray())[0]?.size).toBe(picked.size);
  });

  it("keeps two different phone photos that share a name", async () => {
    const db = await openLibrary();
    sendDocument.mockImplementation(uploaded);
    await db.queue.put(item("image.jpg"));
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["image.jpg"]).toBe("done"));

    const other = new File(["a different photo"], "image.jpg", { lastModified: 2 });
    await db.queue.put(
      item("second", { path: "image.jpg", name: "image.jpg", blob: other, size: other.size }),
    );
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states()).second).toBe("done"));

    const files = await db.files.toArray();
    expect(files.map((f) => [f.path, f.trashedAt]).sort()).toEqual([
      ["image (2).jpg", null],
      ["image.jpg", null],
    ]);
  });

  it("puts a changed PC file where its old version was moved to, and never on a moved file's place", async () => {
    const db = await openLibrary();
    sendDocument.mockImplementation(uploaded);
    await db.sources.put({
      id: "pc",
      kind: "folder",
      label: "Pictures",
      topicId: 8,
      createdAt: 0,
      lastScanAt: null,
      autoSync: false,
      excludes: [],
    });
    const old = {
      sourceId: "pc",
      size: 1,
      mime: "image/jpeg",
      kind: "photo" as const,
      modifiedAt: 1,
      takenAt: null,
      date: 1,
      hash: "old",
      quick: "old",
      parts: [{ chatId: 100, messageId: 999, size: 1 }],
      vault: false,
      uploadedAt: 1,
      trashedAt: null,
      favorite: false,
    };
    // a.jpg was moved to Best/ in Shinduk; it is still a.jpg on the PC.
    await db.files.put({ ...old, id: "moved", path: "Best/a.jpg", originPath: "a.jpg", name: "a.jpg" });
    // The PC's a.jpg changed, and a new Best/a.jpg appeared on the PC.
    await db.queue.bulkPut([
      item("changed", { sourceId: "pc", path: "a.jpg", name: "a.jpg", replaces: "a.jpg" }),
      item("fresh", { sourceId: "pc", path: "Best/a.jpg", name: "a.jpg" }),
    ]);
    uploadEngine.kick();
    await vi.waitFor(async () => expect(await states()).toEqual({ changed: "done", fresh: "done" }));

    const files = await db.files.toArray();
    const live = files.filter((f) => !f.trashedAt).map((f) => [f.path, f.originPath ?? null]);
    expect(live.sort()).toEqual([
      ["Best/a (2).jpg", "Best/a.jpg"],
      ["Best/a.jpg", "a.jpg"],
    ]);
    expect((await db.files.get("moved"))?.trashedAt).toBeTruthy();
  });

  it("keeps going after one file fails", async () => {
    const db = await openLibrary();
    sendDocument.mockRejectedValueOnce(new Error("FILE_PARTS_INVALID"));
    sendDocument.mockImplementation(uploaded);
    await db.queue.bulkPut([
      item("bad.bin", { attempts: 5 }),
      item("good.jpg", { createdAt: Date.now() + 1 }),
    ]);
    uploadEngine.kick();
    await vi.waitFor(async () => expect(await states()).toEqual({ "bad.bin": "failed", "good.jpg": "done" }));
  });

  it("sends a picture once when two copies of it are in work at the same time", async () => {
    const db = await openLibrary();
    let release = () => undefined as void;
    sendDocument.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ messageId: 1 });
        }),
    );
    sendDocument.mockImplementation(uploaded);
    const copy = (name: string) => new File(["the same picture"], name, { lastModified: 1 });
    // The same picture in two folders, both picked up by the two workers at once.
    await db.queue.bulkPut([
      item("a/IMG_1.jpg", { blob: copy("IMG_1.jpg"), size: copy("x").size }),
      item("b/IMG_1 copy.jpg", { blob: copy("IMG_1 copy.jpg"), size: copy("x").size }),
    ]);
    uploadEngine.kick();
    await vi.waitFor(() => expect(sendDocument).toHaveBeenCalledTimes(1));
    await vi.waitFor(async () =>
      expect(Object.values(await states()).filter((state) => state === "reading")).toHaveLength(1),
    );
    release();

    await vi.waitFor(async () =>
      expect(await states()).toEqual({ "a/IMG_1.jpg": "done", "b/IMG_1 copy.jpg": "skipped" }),
    );
    expect(sendDocument).toHaveBeenCalledTimes(1);
    const files = await db.files.toArray();
    expect(files).toHaveLength(2);
    expect(files[0]?.parts).toEqual(files[1]?.parts);
  });

  it("holds the whole queue, without failing files, while Telegram asks for a long wait", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    // An hour behind the real clock, so the hold is long over when the other tests run.
    vi.setSystemTime(Date.now() - 60 * 60_000);
    const db = await openLibrary();
    sendDocument.mockRejectedValue(new Error("FLOOD_WAIT_900"));
    await db.queue.bulkPut([item("a.jpg"), item("b.jpg", { createdAt: Date.now() + 1 })]);
    uploadEngine.kick();

    await vi.waitFor(() => expect(uploadEngine.getSnapshot().running).toBe(false));
    expect(uploadEngine.getSnapshot().holding).toBe("telegram");
    expect(await states()).toEqual({ "a.jpg": "queued", "b.jpg": "queued" });
    expect((await db.queue.toArray()).map((q) => q.attempts)).toEqual([0, 0]);
    const calls = sendDocument.mock.calls.length;
    expect(calls).toBeLessThanOrEqual(2);

    // Nothing is sent during the wait; afterwards the queue carries on by itself.
    sendDocument.mockReset();
    sendDocument.mockImplementation(uploaded);
    await vi.advanceTimersByTimeAsync(800_000);
    expect(sendDocument).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(110_000);
    await vi.waitFor(async () => expect(await states()).toEqual({ "a.jpg": "done", "b.jpg": "done" }));
    expect(uploadEngine.getSnapshot().holding).toBeNull();
  });
});

describe("resumeText", () => {
  const fmt = {
    date: (at: number | Date) => `time ${String(at)}`,
    dateTime: (at: number | Date) => `date ${String(at)}`,
  };
  it("gives a time for a wait of a few hours, and the date for a longer one", () => {
    expect(resumeText(3_600_000, fmt, 0)).toBe("time 3600000");
    expect(resumeText(86_400_000, fmt, 0)).toBe("date 86400000");
    expect(resumeText(null, fmt, 0)).toBe("…");
  });
});

describe("sameMedia", () => {
  const video = {
    name: "IMG_0042.MOV",
    kind: "video" as const,
    width: 1920,
    height: 1080,
    duration: 12.4,
    takenAt: 5,
  };
  it("knows a video picked again on an iPhone, even with a new date", () => {
    expect(sameMedia(video, { ...video, name: "img_0042.mov", duration: 12.45, takenAt: 99_999 })).toBe(true);
  });
  it("keeps different videos apart", () => {
    expect(sameMedia(video, { ...video, duration: 30 })).toBe(false);
    expect(sameMedia(video, { ...video, name: "IMG_0043.MOV" })).toBe(false);
    expect(sameMedia(video, { ...video, width: 1280 })).toBe(false);
    expect(sameMedia({ ...video, duration: undefined }, video)).toBe(false);
  });
  it("needs the date taken for photos", () => {
    const photo = { name: "image.jpg", kind: "photo" as const, width: 4032, height: 3024, takenAt: 1000 };
    expect(sameMedia(photo, { ...photo, takenAt: 1500 })).toBe(true);
    expect(sameMedia(photo, { ...photo, takenAt: 60_000 })).toBe(false);
    expect(sameMedia({ ...photo, takenAt: null }, photo)).toBe(false);
  });
});
