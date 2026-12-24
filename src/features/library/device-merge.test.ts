// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildCaption } from "./caption";
import { getMeta, libraryDb, META, setMeta } from "./db";
import {
  buildSnapshot,
  importSnapshot,
  INDEX_BACKUP_BUSY,
  INDEX_BACKUP_DELAY,
  indexBackupDue,
  latestBackups,
  mergeSnapshot,
  rebuildFromCaptions,
  rememberDeleted,
  syncFromOtherDevices,
} from "./library-service";
import type { FileEntry, IndexSnapshot, ShareEntry, Source, VaultKeys } from "./types";

const fake = {
  searchDocuments: vi.fn(),
  download: vi.fn(),
};
vi.mock("@/infrastructure/telegram", () => ({
  telegram: () => fake,
  TgAuthError: class TgAuthError extends Error {},
}));

let user = 900;
beforeEach(() => {
  user += 1;
  libraryDb(user);
  fake.searchDocuments.mockReset();
  fake.download.mockReset();
});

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
  parts: [{ chatId: 1, messageId: Number(id.replace(/\D/g, "")) || 1, size: 10 }],
  vault: false,
  uploadedAt: 1,
  trashedAt: null,
  favorite: false,
  ...extra,
});

const source = (id: string): Source => ({
  id,
  kind: "folder",
  label: id,
  topicId: 5,
  createdAt: 1,
  lastScanAt: 9,
  autoSync: true,
  excludes: [],
});

const snapshot = (extra: Partial<IndexSnapshot>): IndexSnapshot => ({
  format: "shinduk-index",
  version: 1,
  exportedAt: 1,
  libraryChatId: 1,
  sources: [],
  files: [],
  vault: null,
  ...extra,
});

const gz = (value: unknown) =>
  new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream("gzip"));

describe("mergeSnapshot", () => {
  it("adds only what this device lacks and keeps what it has", async () => {
    const db = libraryDb();
    await db.files.bulkPut([file("f1", { favorite: true }), file("f2"), file("f3")]);
    await rememberDeleted(["f9"]);

    const added = await mergeSnapshot(
      snapshot({
        sources: [source("pc")],
        files: [file("f1", { favorite: false, trashedAt: 5 }), file("f4"), file("f9")],
        deleted: ["f3"],
        vault: { salt: "s", iterations: 1, byPassword: { iv: "", data: "" } } as IndexSnapshot["vault"],
        inviteCode: "SHK-1",
      }),
    );

    expect(added).toBe(1);
    expect((await db.files.toCollection().primaryKeys()).sort()).toEqual(["f1", "f2", "f4"]);
    // This device's own entry is untouched.
    expect(await db.files.get("f1")).toMatchObject({ favorite: true, trashedAt: null });
    expect(await db.sources.get("pc")).toMatchObject({ autoSync: false, lastScanAt: null });
    expect(await getMeta(META.vaultKeys)).toBeTruthy();
    expect(await getMeta(META.inviteCode)).toBe("SHK-1");
    expect(await getMeta<string[]>(META.deletedFiles)).toEqual(["f9", "f3"]);
    expect(await getMeta(META.dirtySince)).toBeTruthy();
  });

  it("never replaces a vault or invite this device has", async () => {
    await setMeta(META.vaultKeys, { mine: true });
    await setMeta(META.inviteCode, "MINE");
    await mergeSnapshot(
      snapshot({
        vault: { theirs: true } as unknown as IndexSnapshot["vault"],
        inviteCode: "THEIRS",
      }),
    );
    expect(await getMeta(META.vaultKeys)).toEqual({ mine: true });
    expect(await getMeta(META.inviteCode)).toBe("MINE");
  });

  it("changes nothing (and asks for no backup) when there is nothing new", async () => {
    await libraryDb().files.put(file("f1"));
    expect(await mergeSnapshot(snapshot({ files: [file("f1")] }))).toBe(0);
    expect(await getMeta(META.dirtySince)).toBeUndefined();
  });
});

describe("latestBackups", () => {
  it("keeps the newest backup of each device, and every older unnamed one", async () => {
    fake.searchDocuments.mockResolvedValue({
      nextOffsetId: null,
      items: [
        { messageId: 1, date: 10, fileName: "shinduk-index-2026-a.json.gz" },
        { messageId: 2, date: 20, fileName: "shinduk-index-2026-b.json.gz" },
        { messageId: 3, date: 30, fileName: "shinduk-index-2026-c-dabc12345.json.gz" },
        { messageId: 4, date: 40, fileName: "shinduk-index-2026-d-dabc12345.json.gz" },
        { messageId: 5, date: 35, fileName: "shinduk-index-2026-e-dzz.json.gz" },
        { messageId: 6, date: 50, fileName: "IMG_0001.jpg" },
      ],
    });
    expect(await latestBackups(1, 2)).toEqual([
      { messageId: 4, date: 40, device: "abc12345" },
      { messageId: 5, date: 35, device: "zz" },
      { messageId: 2, date: 20, device: null },
      { messageId: 1, date: 10, device: null },
    ]);
  });
});

describe("syncFromOtherDevices", () => {
  it("merges other devices' newest backups once, never its own", async () => {
    await setMeta(META.libraryChatId, 1);
    await setMeta(META.systemTopicId, 2);
    await setMeta(META.deviceId, "me");
    fake.searchDocuments.mockResolvedValue({
      nextOffsetId: null,
      items: [
        { messageId: 7, date: 70, fileName: "shinduk-index-x-dme.json.gz" },
        { messageId: 8, date: 80, fileName: "shinduk-index-x-dphone.json.gz" },
      ],
    });
    fake.download.mockImplementation(() =>
      gz(snapshot({ deviceId: "phone", files: [file("p1"), file("p2")] })),
    );

    expect(await syncFromOtherDevices()).toBe(2);
    expect(fake.download).toHaveBeenCalledTimes(1);
    expect(fake.download).toHaveBeenCalledWith({ chatId: 1, messageId: 8 });
    // Already merged: not downloaded again.
    expect(await syncFromOtherDevices()).toBe(0);
    expect(fake.download).toHaveBeenCalledTimes(1);
  });
});

describe("rebuildFromCaptions", () => {
  it("adds files it finds but leaves known ones as they are", async () => {
    const db = libraryDb();
    await db.files.put(file("k1", { favorite: true, trashedAt: 3, sourceId: "src" }));
    const doc = (id: string, messageId: number) => ({
      chatId: 1,
      messageId,
      topicId: 5,
      date: 100,
      fileName: `${id}.jpg`,
      mime: "image/jpeg",
      size: 10,
      caption: buildCaption({ id, src: "src", p: `${id}.jpg`, s: 10, m: 1 }, "today"),
      hasThumb: false,
    });
    fake.searchDocuments.mockResolvedValue({ nextOffsetId: null, items: [doc("k1", 1), doc("n1", 2)] });

    expect(await rebuildFromCaptions(1, [{ id: 5, title: "💻 PC" }])).toBe(1);
    expect(await db.files.get("k1")).toMatchObject({ favorite: true, trashedAt: 3 });
    expect(await db.files.get("n1")).toMatchObject({ name: "n1.jpg" });
  });
});

describe("a rebuild after an upload that stopped half-way", () => {
  const piece = (id: string, messageId: number, pi: number, pc: number, sent: number, extra = {}) => ({
    chatId: 1,
    messageId,
    topicId: 5,
    date: 100,
    fileName: `${id}.mp4.part${String(pi + 1)}of${String(pc)}`,
    mime: "video/mp4",
    size: sent,
    caption: buildCaption(
      { id, src: "src", p: `${id}.mp4`, s: 30, m: 1, h: "hash", pi, pc, ...extra },
      "today",
    ),
    hasThumb: false,
  });

  it("takes only files whose every piece is there", async () => {
    fake.searchDocuments.mockResolvedValue({
      nextOffsetId: null,
      items: [
        piece("whole", 1, 0, 2, 20),
        piece("whole", 2, 1, 2, 10),
        // Cut after the first piece.
        piece("cut", 3, 0, 2, 20),
        // The first piece is gone.
        piece("headless", 4, 1, 2, 10),
        // All there, but one is too short.
        piece("short", 5, 0, 2, 20),
        piece("short", 6, 1, 2, 4),
      ],
    });
    expect(await rebuildFromCaptions(1, [{ id: 5, title: "💻 PC" }])).toBe(1);
    expect((await libraryDb().files.toCollection().primaryKeys()).sort()).toEqual(["whole"]);
  });

  it("takes vault pieces, which are bigger than what they hold", async () => {
    fake.searchDocuments.mockResolvedValue({
      nextOffsetId: null,
      items: [piece("v", 1, 0, 1, 90, { e: 1 })],
    });
    expect(await rebuildFromCaptions(1, [{ id: 5, title: "🔐 Vault" }])).toBe(1);
  });
});

describe("a new device, restored from two backups", () => {
  it("doesn't bring back what was deleted for good, from either of them", async () => {
    await importSnapshot(snapshot({ files: [file("f1"), file("f2")], deleted: ["f2", "f3"] }));
    // An old phone's backup, from before f3 was deleted.
    await mergeSnapshot(snapshot({ files: [file("f1"), file("f3")] }), { markChanged: false });
    expect(await libraryDb().files.toCollection().primaryKeys()).toEqual(["f1"]);
    expect(await getMeta(META.deletedFiles)).toEqual(["f2", "f3"]);
  });
});

describe("when the index is saved", () => {
  it("a minute after a change, and every ten minutes while files upload", () => {
    const now = 1_000_000_000;
    expect(indexBackupDue(null, false, now)).toBe(false);
    expect(indexBackupDue(now - INDEX_BACKUP_DELAY + 1, false, now)).toBe(false);
    expect(indexBackupDue(now - INDEX_BACKUP_DELAY, false, now)).toBe(true);
    expect(indexBackupDue(now - INDEX_BACKUP_DELAY, true, now)).toBe(false);
    expect(indexBackupDue(now - INDEX_BACKUP_BUSY, true, now)).toBe(true);
  });
});

describe("changes made on another device", () => {
  const keys = (extra: Partial<VaultKeys> = {}): VaultKeys => ({
    salt: "salt",
    iterations: 1,
    byPassword: { iv: "p1", data: "p1" },
    byRecovery: { iv: "r1", data: "r1" },
    createdAt: 1,
    ...extra,
  });
  const share = (id: string, extra: Partial<ShareEntry> = {}): ShareEntry => ({
    id,
    fileIds: ["f1"],
    name: "f1.jpg",
    size: 1,
    url: `https://example.test/s/#${id}`,
    ownerSecret: "o",
    createdAt: 1,
    expiresAt: Date.now() + 1_000_000,
    maxDownloads: null,
    hasPassword: false,
    vault: false,
    ...extra,
  });

  it("takes the newer vault password and the newer recovery key, each on its own", async () => {
    await setMeta(META.vaultKeys, keys({ recoveryAt: 50, byRecovery: { iv: "mine", data: "mine" } }));
    const theirs = keys({ passwordAt: 40, byPassword: { iv: "p2", data: "p2" } });
    await mergeSnapshot(snapshot({ vault: theirs }));
    expect(await getMeta(META.vaultKeys)).toMatchObject({
      byPassword: { iv: "p2" },
      byRecovery: { iv: "mine" },
      passwordAt: 40,
      recoveryAt: 50,
    });
    // An older backup never brings the old password back.
    await setMeta(META.dirtySince, null);
    await mergeSnapshot(snapshot({ vault: keys() }));
    expect(await getMeta(META.vaultKeys)).toMatchObject({ byPassword: { iv: "p2" } });
    expect(await getMeta(META.dirtySince)).toBeNull();
  });

  it("never takes the keys of a different vault", async () => {
    await setMeta(META.vaultKeys, keys());
    await mergeSnapshot(snapshot({ vault: keys({ salt: "other", passwordAt: 99 }) }));
    expect(await getMeta(META.vaultKeys)).toEqual(keys());
  });

  it("takes a source's newer name, and that its backup was stopped", async () => {
    const db = libraryDb();
    await db.sources.put(source("pc"));
    await mergeSnapshot(snapshot({ sources: [{ ...source("pc"), label: "Work", changedAt: 10 }] }));
    expect(await db.sources.get("pc")).toMatchObject({ label: "Work", autoSync: true, lastScanAt: 9 });
    await mergeSnapshot(snapshot({ sources: [{ ...source("pc"), label: "Old", changedAt: 5 }] }));
    expect((await db.sources.get("pc"))?.label).toBe("Work");
    await mergeSnapshot(
      snapshot({ sources: [{ ...source("pc"), label: "Work", changedAt: 20, removedAt: 20 }] }),
    );
    expect(await db.sources.get("pc")).toMatchObject({ removedAt: 20, autoSync: false });
  });

  it("sends links, but never one to a vault file or to files it can't check", async () => {
    const db = libraryDb();
    await setMeta(META.libraryChatId, 1);
    await db.files.bulkPut([file("f1"), file("v1", { vault: true })]);
    // Links made before vault ones were marked.
    const old = share("old");
    delete old.vault;
    await db.shares.bulkPut([
      share("plain"),
      old,
      share("secret", { fileIds: ["v1"], vault: true }),
      { ...old, id: "old-secret", fileIds: ["f1", "v1"] },
      { ...old, id: "old-gone", fileIds: ["nope"] },
      share("long-over", { expiresAt: 5 }),
    ]);
    const sent = (await buildSnapshot()).shares?.map((s) => s.id).sort();
    expect(sent).toEqual(["old", "plain"]);
  });

  it("gets links from other devices, and a revoked one ends here", async () => {
    const db = libraryDb();
    await mergeSnapshot(snapshot({ shares: [share("a"), share("over", { expiresAt: 5 })] }));
    expect(await db.shares.toCollection().primaryKeys()).toEqual(["a"]);
    await mergeSnapshot(snapshot({ shares: [share("a", { expiresAt: 100 })] }));
    expect((await db.shares.get("a"))?.expiresAt).toBe(100);
    await mergeSnapshot(snapshot({ shares: [share("a")] }));
    expect((await db.shares.get("a"))?.expiresAt).toBe(100);
  });
});
