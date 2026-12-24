// @vitest-environment node
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as library from "@/features/library";
import { libraryDb, META, parseCaption, setMeta, type QueueItem } from "@/features/library";
import type { UploadCheckpoint } from "@/infrastructure/telegram";
import {
  READ_PHASE_MS,
  resumeText,
  retryDelay,
  sameMedia,
  SPEED_LIFE_MS,
  STALL_MS,
  uploadEngine,
} from "./engine";
import { fullHash, quickFingerprint } from "./hashing";
import { hashOffThread } from "./media-worker-client";
import { SAFE_PIECE } from "./parts";
import { holdFile } from "./picked";

interface Sent {
  signal?: AbortSignal;
  fileName: string;
  file: Blob;
  onProgress?: (sent: number) => void;
  caption: string | (() => string);
  resume?: {
    from: UploadCheckpoint | null;
    save: (checkpoint: UploadCheckpoint) => void;
    read?: (start: number, bytes: Uint8Array) => void;
  };
}
const sendDocument = vi.fn<(input: Sent) => Promise<{ messageId: number }>>();
const { deleteMessages, reconnect, repairTopics, stillOnTelegram, Expired } = vi.hoisted(() => ({
  stillOnTelegram: vi.fn(() => Promise.resolve(true)),
  repairTopics: vi.fn(() => Promise.resolve(false)),
  reconnect: vi.fn(),
  deleteMessages: vi.fn(() => Promise.resolve()),
  Expired: class UploadExpiredError extends Error {},
}));

vi.mock("@/infrastructure/telegram", () => ({
  RESUMABLE_FROM: 10 * 1024 * 1024,
  checkpointLapsed: (c: { at: number }) => Date.now() - c.at >= 6 * 60 * 60_000,
  telegram: () => ({ sendDocument, deleteMessages, reconnect }),
  UploadExpiredError: Expired,
  TgAuthError: class TgAuthError extends Error {
    code = "";
  },
}));
vi.mock("@/features/library", async (importOriginal) => ({
  ...(await importOriginal<typeof library>()),
  ensureSourceTopic: () => Promise.resolve(7),
  repairTopics,
  stillOnTelegram,
  markDirty: () => Promise.resolve(),
  logActivity: () => Promise.resolve(),
}));
const { readMediaInfo } = vi.hoisted(() => ({
  readMediaInfo: vi.fn<() => Promise<object>>(() => Promise.resolve({})),
}));
vi.mock("./media-worker-client", { spy: true });
vi.mock("./media-info", () => ({ readMediaInfo }));
vi.mock("./sources", () => ({
  fileFromSource: () => Promise.resolve(null),
  folderHandle: () => Promise.resolve(null),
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
  deleteMessages.mockClear();
});

const MiB = 1024 * 1024;
/** Big enough to be sent in numbered parts; its middle says which one it is. */
function bigItem(name: string, middle: string, patch: Partial<QueueItem> = {}) {
  const blob = new File([new Uint8Array(6 * MiB), middle, new Uint8Array(6 * MiB)], name, {
    lastModified: 1,
  });
  return item(name, { blob, size: blob.size, ...patch });
}

/** Sends a file as the gateway does: the bytes in order from the checkpoint, then the caption. */
async function sendParts({ file, caption, resume }: Sent, stopAt = Infinity) {
  const partSize = MiB;
  for (let n = resume?.from?.sentThrough ?? 0; n * partSize < file.size; n += 1) {
    if (n === stopAt) throw new Error("FILE_ODD");
    const start = n * partSize;
    resume?.read?.(start, new Uint8Array(await file.slice(start, start + partSize).arrayBuffer()));
    resume?.save({ fileId: "9", partSize, size: file.size, sentThrough: n + 1, at: Date.now() });
  }
  const text = typeof caption === "function" ? caption() : caption;
  return { messageId: (message += 1), text };
}

describe("reading a file once", () => {
  it("hashes a big new file from the bytes it sends", async () => {
    const db = await openLibrary();
    const texts: string[] = [];
    sendDocument.mockImplementation(async (sent) => {
      const { text, ...doc } = await sendParts(sent);
      texts.push(text);
      return doc;
    });
    const big = bigItem("new.mp4", "one");
    await db.queue.put(big);
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["new.mp4"]).toBe("done"));
    const hash = await fullHash(big.blob ?? new Blob());
    expect((await db.files.toArray())[0]?.hash).toBe(hash);
    expect(parseCaption(texts[0])?.h).toBe(hash);
    expect(hashOffThread).not.toHaveBeenCalled();

    // The same content again: found, not sent.
    await db.queue.put({ ...big, id: "copy", path: "copy.mp4", name: "copy.mp4" });
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states()).copy).toBe("skipped"));
    expect(sendDocument).toHaveBeenCalledTimes(1);
    // Only its middle differs, which the quick fingerprint can't see: the whole file decides.
    await db.queue.put(bigItem("other.mp4", "two"));
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["other.mp4"]).toBe("done"));
    expect(sendDocument).toHaveBeenCalledTimes(2);
  });

  it("carries the hash on after a restart, and starts again when the file is another one", async () => {
    const db = await openLibrary();
    const big = bigItem("cut.mp4", "one");
    sendDocument.mockImplementationOnce((sent) => sendParts(sent, 5));
    sendDocument.mockImplementation(sendParts);
    await db.queue.put(big);
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["cut.mp4"]).toBe("done"));
    const from = sendDocument.mock.calls[1]?.[0].resume?.from;
    expect(from?.sentThrough).toBeGreaterThan(0);
    expect((await db.files.toArray())[0]?.hash).toBe(await fullHash(big.blob ?? new Blob()));

    const half = {
      hash: null,
      quick: await quickFingerprint(big.blob ?? new Blob()),
      id: "half",
      limit: 1000 * MiB,
      parts: [],
      open: { fileId: "9", partSize: MiB, size: big.size, sentThrough: 3, at: Date.now() },
      hashed: { at: 3 * MiB, state: new Uint8Array(3) },
    };
    const edited = bigItem("edited.mp4", "new", { resume: { ...half, modified: 5 } });
    await db.files.clear();
    await db.queue.put(edited);
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["edited.mp4"]).toBe("done"));
    expect(sendDocument.mock.lastCall?.[0].resume?.from).toBeNull();
    expect((await db.files.toArray())[0]?.hash).toBe(await fullHash(edited.blob ?? new Blob()));

    // The same file, but a kept hash this version can't read: the file is read once more, the upload goes on.
    await db.files.clear();
    await db.queue.put(bigItem("old.mp4", "new", { resume: { ...half, modified: 1 } }));
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["old.mp4"]).toBe("done"));
    expect(sendDocument.mock.lastCall?.[0].resume?.from?.sentThrough).toBe(3);
    expect((await db.files.toArray())[0]).toMatchObject({
      id: "half",
      hash: await fullHash(edited.blob ?? new Blob()),
    });
  });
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

  it("knows a phone photo picked again, whatever the case of its name", async () => {
    const db = await openLibrary();
    sendDocument.mockImplementation(uploaded);
    readMediaInfo.mockResolvedValue({ takenAt: 1_700_000_000_000, width: 4032, height: 3024 });
    await db.queue.put(item("IMG_1.JPG"));
    uploadEngine.kick();
    await vi.waitFor(async () => expect(await states()).toEqual({ "IMG_1.JPG": "done" }));

    // The phone hands over a fresh copy: other bytes, the same picture.
    const copy = new File(["converted again"], "img_1.jpg", { lastModified: 2 });
    await db.queue.put(item("img_1.jpg", { blob: copy, size: copy.size }));
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["img_1.jpg"]).toBe("skipped"));
    expect(sendDocument).toHaveBeenCalledTimes(1);
    expect(await db.files.count()).toBe(1);
    readMediaInfo.mockReset();
    readMediaInfo.mockResolvedValue({});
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

  it("sends a file again whose copy on Telegram is gone, in its old place", async () => {
    const db = await openLibrary();
    sendDocument.mockImplementation(uploaded);
    await db.queue.put(item("a.jpg"));
    uploadEngine.kick();
    await vi.waitFor(async () => expect(await states()).toEqual({ "a.jpg": "done" }));
    const [first] = await db.files.toArray();
    if (!first) throw new Error("not uploaded");
    await db.files.update(first.id, { favorite: true });
    await db.files.put({ ...first, id: "twin", path: "other/a.jpg" });

    // In the library and fine: skipped. Found missing: sent, and its twin gets the new copy too.
    await db.queue.put(item("a.jpg", { id: "again" }));
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states()).again).toBe("skipped"));
    expect(sendDocument).toHaveBeenCalledTimes(1);
    await setMeta(META.lostFiles, [first.id, "twin"]);
    await db.queue.put(item("a.jpg", { id: "lost" }));
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states()).lost).toBe("done"));
    expect(sendDocument).toHaveBeenCalledTimes(2);
    const files = await db.files.toArray();
    expect(files.map((f) => [f.path, f.favorite]).sort()).toEqual([
      ["a.jpg", true],
      ["other/a.jpg", false],
    ]);
    expect(new Set(files.map((f) => f.parts[0]?.messageId))).toEqual(new Set([message]));
    expect(files.map((f) => f.id)).not.toContain(first.id);
    expect(files.find((f) => f.path === "a.jpg")?.id).toBe((await db.queue.get("lost"))?.fileId);
  });

  it("asks for a new connection when nothing gets through, and says so", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    const db = await openLibrary();
    reconnect.mockClear();
    // One part goes out, then the connection is dead until a new one is made.
    sendDocument.mockImplementation((sent) => {
      if (reconnect.mock.calls.length > 0) return uploaded();
      sent.onProgress?.(5);
      return new Promise(() => undefined);
    });
    await db.queue.put(item("night.jpg"));
    uploadEngine.kick();
    await vi.waitFor(() => expect(uploadEngine.getSnapshot().speed).toBeGreaterThan(0));
    await vi.advanceTimersByTimeAsync(SPEED_LIFE_MS);
    expect(uploadEngine.getSnapshot()).toMatchObject({ speed: 0, stuck: false });
    expect(reconnect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(STALL_MS - SPEED_LIFE_MS + 10);
    expect(uploadEngine.getSnapshot().stuck).toBe(true);
    expect(reconnect).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(async () => expect((await states())["night.jpg"]).toBe("done"));
    expect(uploadEngine.getSnapshot().stuck).toBe(false);
  });

  it("never gives up on a file because the connection is bad", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const db = await openLibrary();
    sendDocument.mockRejectedValue(new Error("network down"));
    await db.queue.put(item("trip.mp4", { attempts: 40 }));
    uploadEngine.kick();
    await vi.waitFor(() => expect(sendDocument).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => expect(uploadEngine.getSnapshot().running).toBe(false));
    const held = await db.queue.get("trip.mp4");
    expect(held).toMatchObject({ state: "queued", attempts: 41, error: "network" });
    expect(held?.retryAt).toBeGreaterThan(Date.now());

    // Not tried before its time...
    sendDocument.mockReset();
    sendDocument.mockImplementation(uploaded);
    uploadEngine.kick();
    await vi.waitFor(() => expect(uploadEngine.getSnapshot().running).toBe(false));
    expect(sendDocument).not.toHaveBeenCalled();
    // ...but at once when the internet is back.
    await uploadEngine.retryNow();
    await vi.waitFor(async () => expect((await states())["trip.mp4"]).toBe("done"));
  });

  it("carries on a cut upload from its checkpoint, and forgets it once done", async () => {
    const db = await openLibrary();
    const checkpoint = { fileId: "9", partSize: 1, size: 1, sentThrough: 3, at: Date.now() };
    sendDocument.mockImplementationOnce(({ resume }) => {
      resume?.save(checkpoint);
      return Promise.reject(new Error("FILE_ODD"));
    });
    sendDocument.mockImplementation(uploaded);
    await db.queue.put(item("long.mp4"));
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["long.mp4"]).toBe("done"));
    expect(sendDocument.mock.calls[0]?.[0].resume?.from).toBeNull();
    expect(sendDocument.mock.calls[1]?.[0].resume?.from).toEqual(checkpoint);
    expect((await db.queue.get("long.mp4"))?.resume).toBeUndefined();
  });

  it("sends only the missing pieces of a file after a restart", async () => {
    const db = await openLibrary();
    sendDocument.mockImplementation(uploaded);
    const big = new File([new Uint8Array(1.5 * 1024 * 1024)], "big.bin", { lastModified: 1 });
    const hash = await fullHash(big);
    await db.queue.put(
      item("big.bin", {
        blob: big,
        size: big.size,
        resume: {
          hash,
          id: "kept-id",
          limit: 512 * 1024,
          parts: [
            { chatId: 100, messageId: 501, size: 512 * 1024 },
            { chatId: 100, messageId: 502, size: 512 * 1024 },
          ],
        },
      }),
    );
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["big.bin"]).toBe("done"));
    expect(sendDocument.mock.calls.map(([sent]) => sent.fileName)).toEqual(["big.bin.part3of3"]);
    const [file] = await db.files.toArray();
    expect(file?.id).toBe("kept-id");
    expect(file?.parts.slice(0, 2).map((p) => p.messageId)).toEqual([501, 502]);
    expect(deleteMessages).not.toHaveBeenCalled();
  });

  it("starts again, and removes the old pieces, when the file changed meanwhile", async () => {
    const db = await openLibrary();
    sendDocument.mockImplementation(uploaded);
    await db.queue.put(
      item("edited.bin", {
        resume: {
          hash: "of the old content",
          id: "old",
          limit: 512 * 1024,
          parts: [{ chatId: 100, messageId: 601, size: 5 }],
        },
      }),
    );
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["edited.bin"]).toBe("done"));
    expect((await db.files.toArray())[0]?.id).not.toBe("old");
    expect(deleteMessages).toHaveBeenCalledWith(100, [601]);
  });

  it("uses smaller pieces once Telegram has dropped a half-sent file", async () => {
    const db = await openLibrary();
    sendDocument.mockRejectedValueOnce(new Expired("upload-expired"));
    let limit: number | undefined;
    sendDocument.mockImplementation(async () => {
      limit = (await db.queue.get("slow.mp4"))?.resume?.limit;
      return uploaded();
    });
    await db.queue.put(item("slow.mp4"));
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["slow.mp4"]).toBe("done"));
    expect(limit).toBe(SAFE_PIECE);
    expect((await db.queue.get("slow.mp4"))?.attempts).toBe(0);
  });

  it("uses smaller pieces for a half-sent file that is too old to carry on", async () => {
    const db = await openLibrary();
    let seen: { limit?: number | undefined; from?: unknown } = {};
    sendDocument.mockImplementation(async (sent) => {
      seen = { limit: (await db.queue.get("day2.mp4"))?.resume?.limit, from: sent.resume?.from };
      return sendParts(sent);
    });
    const queued = bigItem("day2.mp4", "x");
    const blob = queued.blob as File;
    await db.queue.put({
      ...queued,
      resume: {
        hash: null,
        quick: await quickFingerprint(blob),
        modified: 1,
        id: "kept",
        limit: 1992 * MiB,
        parts: [],
        open: { fileId: "9", partSize: MiB, size: blob.size, sentThrough: 5, at: Date.now() - 7 * 3_600_000 },
      },
    });
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["day2.mp4"]).toBe("done"));
    expect(seen).toEqual({ limit: SAFE_PIECE, from: null });
  });

  it("gives a slow disk the time it needs, as long as the hash moves on", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const db = await openLibrary();
    sendDocument.mockImplementation(uploaded);
    let finish: (hash: string) => void = () => undefined;
    const moved: (() => void)[] = [];
    vi.mocked(hashOffThread).mockImplementationOnce((_file, options) => {
      moved.push(() => options?.onProgress?.(1));
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    // A file that was split before is hashed whole first.
    await db.queue.put(
      bigItem("huge.mkv", "y", { resume: { hash: "h1", id: "k", limit: 8 * MiB, parts: [] } }),
    );
    uploadEngine.kick();
    await vi.waitFor(() => expect(moved).toHaveLength(1));
    for (let n = 0; n < 5; n += 1) {
      await vi.advanceTimersByTimeAsync(READ_PHASE_MS - 1000);
      moved[0]?.();
    }
    finish("h1");
    await vi.waitFor(async () => expect((await states())["huge.mkv"]).toBe("done"));
    expect((await db.queue.get("huge.mkv"))?.attempts).toBe(0);
  });

  it("stops a file on its way when Wi-Fi is gone, and carries on later", async () => {
    const db = await openLibrary();
    const connection = { type: "wifi" };
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => (k.endsWith("Prefs") ? '{"wifiOnly":true}' : null),
    });
    vi.stubGlobal("navigator", { onLine: true, connection });
    sendDocument.mockImplementationOnce(
      ({ signal }) =>
        new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new Error("cut")))),
    );
    sendDocument.mockImplementation(uploaded);
    await db.queue.put(item("trip.mp4"));
    uploadEngine.kick();
    await vi.waitFor(() => expect(sendDocument).toHaveBeenCalledTimes(1));
    connection.type = "cellular";
    uploadEngine.checkHold();
    await vi.waitFor(async () => expect((await states())["trip.mp4"]).toBe("queued"));
    await vi.waitFor(() =>
      expect(uploadEngine.getSnapshot()).toMatchObject({ running: false, holding: "wifi" }),
    );
    expect((await db.queue.get("trip.mp4"))?.attempts).toBe(0);
    connection.type = "wifi";
    uploadEngine.checkHold();
    await vi.waitFor(async () => expect((await states())["trip.mp4"]).toBe("done"));
    vi.unstubAllGlobals();
  });

  it("makes a new topic when a folder's was deleted in Telegram", async () => {
    const db = await openLibrary();
    repairTopics.mockResolvedValueOnce(true);
    sendDocument.mockRejectedValueOnce(new Error("TOPIC_DELETED"));
    sendDocument.mockImplementation(uploaded);
    await db.queue.put(item("a.pdf"));
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["a.pdf"]).toBe("done"));
    expect(repairTopics).toHaveBeenCalledTimes(1);
    expect((await db.queue.get("a.pdf"))?.attempts).toBe(0);
  });

  it("remembers the new date of a file that was only touched", async () => {
    const db = await openLibrary();
    await db.sources.put({
      id: "pc2",
      kind: "folder",
      label: "Docs",
      topicId: 8,
      createdAt: 0,
      lastScanAt: null,
      autoSync: true,
      excludes: [],
    });
    sendDocument.mockImplementation(uploaded);
    await db.queue.put(item("first", { sourceId: "pc2", path: "a.txt", name: "a.txt" }));
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states()).first).toBe("done"));
    const same = (await db.queue.get("first"))?.size;
    await db.queue.put(
      item("first", {
        id: "touched",
        sourceId: "pc2",
        path: "a.txt",
        name: "a.txt",
        lastModified: 99_000,
        size: same,
      }),
    );
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states()).touched).toBe("skipped"));
    expect((await db.files.toArray()).map((f) => f.modifiedAt)).toEqual([99_000]);
  });

  it("keeps going after one file fails", async () => {
    const db = await openLibrary();
    // By name: two files go out at once, and either may be first.
    sendDocument.mockImplementation((sent) =>
      sent.fileName === "bad.bin" ? Promise.reject(new Error("FILE_PARTS_INVALID")) : uploaded(),
    );
    await db.queue.bulkPut([
      item("bad.bin", { attempts: 5 }),
      item("good.jpg", { createdAt: Date.now() + 1 }),
    ]);
    uploadEngine.kick();
    await vi.waitFor(async () => expect(await states()).toEqual({ "bad.bin": "failed", "good.jpg": "done" }));
  });

  it("lists nothing, and leaves no piece, when cancelled at the last moment", async () => {
    const db = await openLibrary();
    sendDocument.mockImplementation(async () => {
      await db.queue.delete("late.bin");
      return { messageId: 777 };
    });
    await db.queue.put(item("late.bin"));
    uploadEngine.kick();
    await vi.waitFor(() => expect(deleteMessages).toHaveBeenCalledWith(100, [777]));
    expect(await db.files.count()).toBe(0);
  });

  it("sends a file again when its copy is no longer in Telegram", async () => {
    const db = await openLibrary();
    sendDocument.mockImplementation(uploaded);
    const copy = (name: string) => new File(["the same content"], name, { lastModified: 1 });
    await db.queue.put(item("first.bin", { blob: copy("first.bin"), size: copy("x").size }));
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["first.bin"]).toBe("done"));
    stillOnTelegram.mockResolvedValueOnce(false);
    await db.queue.put(item("second.bin", { blob: copy("second.bin"), size: copy("x").size }));
    uploadEngine.kick();
    await vi.waitFor(async () => expect((await states())["second.bin"]).toBe("done"));
    expect(sendDocument).toHaveBeenCalledTimes(2);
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

describe("retryDelay", () => {
  it("grows, but never past 15 minutes", () => {
    expect([1, 2, 3, 20, 5000].map(retryDelay)).toEqual([30_000, 60_000, 120_000, 900_000, 900_000]);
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
