// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SendDocumentInput } from "@/infrastructure/telegram";
import { getMeta, libraryDb, markDirty, META, setMeta } from "./db";
import { changesAreEnough, EVERYTHING } from "./file-changes";
import {
  backupIndex,
  buildSnapshot,
  openLibrary,
  rememberDeleted,
  syncFromOtherDevices,
} from "./library-service";
import type { FileEntry } from "./types";

/** The System topic: messages with their files. */
const { topic, gateway } = vi.hoisted(() => {
  const topic = new Map<number, { name: string; caption: string; file: Blob }>();
  let next = 0;
  const gateway = {
    sendDocument: (input: SendDocumentInput) => {
      next += 1;
      topic.set(next, {
        name: input.fileName,
        caption: input.caption as string,
        file: input.file as Blob,
      });
      return Promise.resolve({ messageId: next });
    },
    pin: () => Promise.resolve(),
    deleteMessages: (_: number, ids: number[]) => {
      for (const id of ids) topic.delete(id);
      return Promise.resolve();
    },
    searchDocuments: ({ query = "" }: { query?: string }) =>
      Promise.resolve({
        nextOffsetId: null,
        items: [...topic]
          .filter(([, m]) => m.caption.includes(query))
          .map(([messageId, m]) => ({ messageId, date: messageId, fileName: m.name })),
      }),
    download: vi.fn(({ messageId }: { messageId: number }) => topic.get(messageId)?.file.stream()),
    listTopics: () => Promise.resolve([{ id: 2, title: "⚙️ System" }]),
  };
  return { topic, gateway };
});
vi.mock("@/infrastructure/telegram", () => ({
  telegram: () => gateway,
  TgAuthError: class TgAuthError extends Error {},
}));

const file = (id: string, extra: Partial<FileEntry> = {}): FileEntry => ({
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
  hash: null,
  quick: `q-${id}`,
  parts: [{ chatId: 1, messageId: 1, size: 10 }],
  vault: false,
  uploadedAt: 1,
  trashedAt: null,
  favorite: false,
  ...extra,
});

let user = 700;
/** A device of the same person: its own database, the same Telegram group. */
async function device(id: string) {
  user += 1;
  const db = libraryDb(user);
  await setMeta(META.libraryChatId, 1);
  await setMeta(META.systemTopicId, 2);
  await setMeta(META.deviceId, id);
  return { db, number: user };
}
const names = () => [...topic.values()].map((m) => m.name.replace(/-2\d{3}.*-d/, "-"));
const listed = async () => (await libraryDb().changes.toCollection().primaryKeys()).sort();

beforeEach(() => {
  topic.clear();
  gateway.download.mockClear();
});

describe("noteFileChanges", () => {
  it("lists every file written, in any way", async () => {
    const { db } = await device("pc");
    await db.files.bulkPut([file("a"), file("b"), file("c"), file("d"), file("e")]);
    await db.changes.clear();
    await db.files.update("a", { favorite: true });
    await db.files.where("id").equals("b").modify({ name: "x" });
    await db.files.delete("c");
    await db.transaction("rw", db.files, () => db.files.add(file("f")));
    expect(await listed()).toEqual(["a", "b", "c", "f"]);
  });

  it("forgets what a transaction that failed wrote", async () => {
    const { db } = await device("pc");
    await db
      .transaction("rw", db.files, async () => {
        await db.files.add(file("a"));
        throw new Error("no");
      })
      .catch(() => undefined);
    expect(await listed()).toEqual([]);
  });

  it("doesn't list thousands one by one", async () => {
    const { db } = await device("pc");
    await db.files.bulkPut(Array.from({ length: 2001 }, (_, i) => file(String(i))));
    expect(await listed()).toEqual([EVERYTHING]);
    await db.changes.clear();
    await db.files.clear();
    expect(await listed()).toEqual([EVERYTHING]);
  });
});

describe("changesAreEnough", () => {
  const base = { messageId: 1, at: 1000 };
  const some = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i) }));
  it("wants a whole backup first, after many changes, and once a week", () => {
    expect(changesAreEnough(undefined, some(1), 1000, 2000)).toBe(false);
    expect(changesAreEnough(base, some(1), 1000, 2000)).toBe(true);
    expect(changesAreEnough(base, some(201), 1000, 2000)).toBe(false);
    expect(changesAreEnough(base, some(2001), 100_000, 2000)).toBe(false);
    expect(changesAreEnough(base, [{ id: EVERYTHING }], 1000, 2000)).toBe(false);
    expect(changesAreEnough(base, some(1), 1000, 1000 + 8 * 24 * 60 * 60_000)).toBe(false);
  });
});

describe("backing up only the changes", () => {
  const library = Array.from({ length: 50 }, (_, i) => file(`f${String(i)}`));

  it("sends one new file alone, and a new device gets the same list as from a whole backup", async () => {
    const { db } = await device("pc");
    await db.files.bulkPut(library);
    await backupIndex();
    expect(names()).toEqual(["shinduk-index-pc.json.gz"]);
    expect(await listed()).toEqual([]);

    await db.files.put(file("new"));
    await backupIndex();
    await db.files.update("f1", { favorite: true, changedAt: 5 });
    await db.files.delete("f2");
    await rememberDeleted(["f2"]);
    await backupIndex();
    await db.files.update("f3", { trashedAt: 9, changedAt: 9 });
    await backupIndex();
    // Each has everything since the whole one, so two are enough.
    expect(names()).toEqual([
      "shinduk-index-pc.json.gz",
      "shinduk-changes-pc.json.gz",
      "shinduk-changes-pc.json.gz",
    ]);
    const [whole, changes] = [...topic.values()].filter((_, i) => i !== 1).map((m) => m.file.size);
    expect(changes).toBeLessThan(whole ?? 0);

    const { files, deleted } = await buildSnapshot();
    const fresh = libraryDb((user += 1));
    await setMeta(META.libraryChatId, 1);
    expect((await openLibrary())?.restored).toBe("snapshot");
    const byId = (a: FileEntry, b: FileEntry) => a.id.localeCompare(b.id);
    expect(await fresh.files.toArray()).toEqual([...files].sort(byId));
    expect(deleted).toEqual(["f2"]);
  });

  it("brings another device the changes without its whole backup again", async () => {
    const pc = await device("pc");
    await pc.db.files.bulkPut(library);
    await backupIndex();
    const phone = await device("phone");
    expect(await syncFromOtherDevices()).toBe(50);
    expect(gateway.download).toHaveBeenCalledTimes(1);

    libraryDb(pc.number);
    await libraryDb().files.put(file("new"));
    await libraryDb().files.update("f1", { favorite: true, changedAt: 5 });
    await libraryDb().files.delete("f2");
    await rememberDeleted(["f2"]);
    await backupIndex();

    gateway.download.mockClear();
    libraryDb(phone.number);
    expect(await syncFromOtherDevices()).toBe(1);
    expect(gateway.download).toHaveBeenCalledTimes(1);
    expect(await libraryDb().files.get("f1")).toMatchObject({ favorite: true });
    expect(await libraryDb().files.get("f2")).toBeUndefined();
    expect(await syncFromOtherDevices()).toBe(0);
    expect(gateway.download).toHaveBeenCalledTimes(1);
  });

  it("is whole again when asked, and takes the changes away", async () => {
    const { db } = await device("pc");
    await db.files.bulkPut(library);
    await backupIndex();
    await db.files.put(file("new"));
    await backupIndex();
    await backupIndex({ whole: true });
    expect(names()).toEqual(["shinduk-index-pc.json.gz", "shinduk-index-pc.json.gz"]);
    expect(await listed()).toEqual([]);
  });

  it("backs up once more when something changed while it was sending", async () => {
    const { db } = await device("pc");
    await db.files.bulkPut(library);
    await markDirty();
    const send = gateway.sendDocument;
    gateway.sendDocument = async (input) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      await db.files.put(file("late"));
      await markDirty();
      return send(input);
    };
    await backupIndex();
    gateway.sendDocument = send;
    expect(await getMeta(META.dirtySince)).toBeTruthy();
    expect(await listed()).toEqual(["late"]);
    await backupIndex();
    expect(await getMeta(META.dirtySince)).toBeNull();
  });

  it("keeps the changes listed when sending failed", async () => {
    const { db } = await device("pc");
    await db.files.bulkPut(library);
    await backupIndex();
    await db.files.put(file("new"));
    await markDirty();
    const send = gateway.sendDocument;
    gateway.sendDocument = () => Promise.reject(new Error("offline"));
    await expect(backupIndex()).rejects.toThrow("offline");
    gateway.sendDocument = send;
    expect(await listed()).toEqual(["new"]);
    expect(await getMeta(META.dirtySince)).toBeTruthy();
  });
});
