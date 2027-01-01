// @vitest-environment node
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { libraryDb, type FileEntry } from "@/features/library";
import { openInbox } from "@/infrastructure/native";
import { fullHash, quickFingerprint } from "./hashing";
import type * as pickedModule from "./picked";
import { heldFile, numberedPath } from "./picked";
import { copiesWritten, inboxInQueue, isMediaFile, keepCopies, queueInbox, queuePicked } from "./sources";

vi.mock("@/infrastructure/telegram", () => ({
  telegram: () => ({}),
  TgAuthError: class TgAuthError extends Error {},
}));
// A tiny limit, so the tests can make "big" picks.
vi.mock("./picked", async (importOriginal) => ({
  ...(await importOriginal<typeof pickedModule>()),
  KEEP_COPY_LIMIT: 20,
}));

let user = 100;
async function phone() {
  user += 1;
  const db = libraryDb(user);
  await db.sources.put({
    id: "phone",
    kind: "device",
    label: "Phone",
    topicId: null,
    createdAt: 0,
    lastScanAt: null,
    autoSync: false,
    excludes: [],
  });
  return db;
}

const photo = (name: string, body = `pixels of ${name}`) => new File([body], name, { lastModified: 1 });

async function backedUp(file: File): Promise<FileEntry> {
  return {
    id: crypto.randomUUID(),
    sourceId: "phone",
    path: file.name,
    name: file.name,
    size: file.size,
    mime: "image/jpeg",
    kind: "photo",
    modifiedAt: 1,
    takenAt: null,
    date: 1,
    hash: "h",
    quick: await quickFingerprint(file),
    parts: [],
    vault: false,
    uploadedAt: 1,
    trashedAt: null,
    favorite: false,
  };
}

describe("numberedPath", () => {
  it("numbers the name, keeping folder and extension", () => {
    expect(numberedPath("2026/12/image.jpg", 2)).toBe("2026/12/image (2).jpg");
    expect(numberedPath("README", 3)).toBe("README (3)");
    expect(numberedPath(".hidden", 2)).toBe(".hidden (2)");
  });
});

describe("queuePicked", () => {
  it("skips what is already backed up or picked twice, and queues the rest", async () => {
    const db = await phone();
    const old = photo("old.jpg");
    await db.files.add(await backedUp(old));
    const progress = vi.fn();

    const result = await queuePicked(
      "phone",
      [
        { folder: "2026/11", files: [old, photo("new.jpg")] },
        { folder: "2026/12", files: [photo("copy.jpg", "pixels of new.jpg"), photo("empty.jpg", "")] },
      ],
      { onProgress: progress },
    );

    expect(result).toEqual({ queued: 1, already: 2, unreadable: 0 });
    const queue = await db.queue.toArray();
    expect(queue.map((q) => q.path)).toEqual(["2026/11/new.jpg"]);
    expect(queue[0]?.quick).toBe(await quickFingerprint(photo("new.jpg")));
    expect(progress).toHaveBeenLastCalledWith(3, 3);
  });

  it("reads a document whole before calling it backed up", async () => {
    const db = await phone();
    const disk = (middle: string) =>
      new File(["a".repeat(70_000), middle, "z".repeat(70_000)], "safe.img", { lastModified: 1 });
    const old = disk("one");
    await db.files.put({ ...(await backedUp(old)), hash: await fullHash(old) });
    // The same ends and size, another middle.
    expect(await quickFingerprint(disk("two"))).toBe(await quickFingerprint(old));
    const pick = (files: File[]) => queuePicked("phone", [{ folder: "", files }]);
    expect(await pick([old])).toMatchObject({ queued: 0, already: 1 });
    expect(await pick([disk("two"), disk("two")])).toMatchObject({ queued: 1, already: 1 });
  });

  it("keeps a small pick in storage but a big one only in memory", async () => {
    const db = await phone();
    expect(await queuePicked("phone", [{ folder: "", files: [photo("a")] }])).toEqual({
      queued: 1,
      already: 0,
      unreadable: 0,
    });
    // The copy is written right after, in the background.
    await copiesWritten();
    expect((await db.queue.toArray())[0]?.blob).toBeDefined();

    const db2 = await phone();
    await queuePicked("phone", [{ folder: "", files: [photo("big-1.jpg"), photo("big-2.jpg")] }]);
    const items = await db2.queue.toArray();
    expect(items.every((q) => q.blob === undefined)).toBe(true);
    expect(items.every((q) => heldFile(q.id)?.name.startsWith("big-"))).toBe(true);
  });

  it("writes no copy for a file that finished uploading first", async () => {
    const db = await phone();
    await queuePicked("phone", [{ folder: "", files: [photo("big-3.jpg"), photo("big-4.jpg")] }]);
    await copiesWritten();
    const [first, second] = await db.queue.toArray();
    if (!first || !second) throw new Error("not queued");
    await db.queue.update(first.id, { state: "done" });
    keepCopies([
      { id: first.id, file: photo("big-3.jpg") },
      { id: second.id, file: photo("big-4.jpg") },
    ]);
    await copiesWritten();
    expect((await db.queue.get(first.id))?.blob).toBeUndefined();
    expect((await db.queue.get(second.id))?.blob).toBeDefined();
  });

  it("leaves out a file that won't open and queues the rest", async () => {
    const db = await phone();
    const broken = photo("broken.jpg");
    Object.defineProperty(broken, "slice", {
      value: () => ({ arrayBuffer: () => Promise.reject(new Error("NotReadableError")) }),
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const result = await queuePicked("phone", [{ folder: "", files: [broken, photo("fine.jpg")] }]);

    expect(result).toEqual({ queued: 1, already: 0, unreadable: 1 });
    expect((await db.queue.toArray()).map((q) => q.name)).toEqual(["fine.jpg"]);
    warn.mockRestore();
  });

  it("gives a waiting item its file back when it is picked again after a restart", async () => {
    const db = await phone();
    const file = photo("long-video.mp4", "a long video that is more than twenty bytes");
    await db.queue.put({
      id: "w1",
      sourceId: "phone",
      path: "long-video.mp4",
      name: "long-video.mp4",
      size: file.size,
      lastModified: 1,
      state: "failed",
      uploaded: 0,
      attempts: 1,
      error: "repick",
      createdAt: 1,
      updatedAt: 1,
      quick: await quickFingerprint(file),
    });

    expect(await queuePicked("phone", [{ folder: "", files: [file] }])).toEqual({
      queued: 1,
      already: 0,
      unreadable: 0,
    });
    expect(await db.queue.count()).toBe(1);
    expect(await db.queue.get("w1")).toMatchObject({ state: "queued", error: null, attempts: 0 });
    expect(heldFile("w1")).toBe(file);
  });

  it("knows a lost file by its name when the phone hands back a different copy", async () => {
    const db = await phone();
    await db.queue.put({
      id: "w2",
      sourceId: "phone",
      path: "IMG_1395.mov",
      name: "IMG_1395.mov",
      size: 999,
      lastModified: 1,
      state: "failed",
      uploaded: 0,
      attempts: 1,
      error: "repick",
      createdAt: 1,
      updatedAt: 1,
      quick: "an older copy",
    });
    const again = photo("IMG_1395.mov", "the same video, converted again by the phone");

    expect(await queuePicked("phone", [{ folder: "", files: [again] }])).toEqual({
      queued: 1,
      already: 0,
      unreadable: 0,
    });
    expect(await db.queue.count()).toBe(1);
    expect(await db.queue.get("w2")).toMatchObject({ state: "queued", error: null, size: again.size });
    expect(heldFile("w2")).toBe(again);
  });
});

describe("isMediaFile", () => {
  it("keeps photos and videos, leaves the rest for a media-only folder", () => {
    for (const name of ["Trip/IMG_0001.HEIC", "a.jpg", "b.PNG", "clip.mp4", "movie.MOV", "c.webp"])
      expect(isMediaFile(name)).toBe(true);
    for (const name of ["report.pdf", "setup.exe", "notes.txt", "song.mp3", "archive.zip", "noext"])
      expect(isMediaFile(name)).toBe(false);
  });
});

describe("files from the Android app's inbox", () => {
  const BODY = new TextEncoder().encode("a scanned page");
  /** The phone's end, as Bridge.kt answers. */
  function android() {
    const dropped: string[] = [];
    const port = {
      onmessage: null as ((event: { data: string | ArrayBuffer }) => void) | null,
      postMessage(message: string) {
        const { id, call, args } = JSON.parse(message) as {
          id: number;
          call: string;
          args: { docs: string[]; start: number; length: number };
        };
        if (call === "dropInbox") dropped.push(...args.docs);
        let data: string | ArrayBuffer = JSON.stringify({
          id,
          result: call === "hello" ? { version: 6 } : null,
        });
        if (call === "read") {
          const bytes = BODY.slice(args.start, args.start + args.length);
          const out = new Uint8Array(4 + bytes.length);
          new DataView(out.buffer).setInt32(0, id);
          out.set(bytes, 4);
          data = out.buffer;
        }
        queueMicrotask(() => port.onmessage?.({ data }));
      },
    };
    vi.stubGlobal("window", { shindukAndroid: port });
    return dropped;
  }
  const scan = (doc: string, name: string) =>
    openInbox({ doc, name, type: "application/pdf", size: BODY.length, modified: 1 });

  it("waits by its place there, with the words read in it, and lets go of a second copy", async () => {
    const dropped = android();
    try {
      const db = await phone();
      const first = await queueInbox(
        "phone",
        [{ folder: "Scans", files: [scan("scan-1-pdf", "Deed.pdf")] }],
        {
          text: () => "deed of land",
        },
      );
      expect(first.queued).toBe(1);
      const [item] = await db.queue.toArray();
      expect(item).toMatchObject({
        path: "Scans/Deed.pdf",
        text: "deed of land",
        inbox: { doc: "scan-1-pdf", name: "Deed.pdf" },
      });
      expect(item?.blob).toBeUndefined();
      expect(await inboxInQueue()).toEqual(new Set(["scan-1-pdf"]));
      expect(dropped).toEqual([]);

      // The same thing shared once more, while the first still waits.
      const second = await queueInbox("phone", [
        { folder: "Scans", files: [scan("share-2-000", "Deed.pdf")] },
      ]);
      // Counted as waiting, but it is the same row.
      expect(second.queued).toBe(1);
      expect(await db.queue.count()).toBe(1);
      expect(dropped).toEqual(["share-2-000"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
