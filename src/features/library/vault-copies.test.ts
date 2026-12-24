// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getMeta, libraryDb, META, setMeta } from "./db";
import {
  backupIndex,
  buildSnapshot,
  ensureSourceTopic,
  importSnapshot,
  mergeSnapshot,
  openLibrary,
  rebuildFromCaptions,
  syncFromOtherDevices,
  VAULT_TOPIC,
} from "./library-service";
import { lostIds } from "./lost-files";
import { mergeVaults } from "./merge";
import type { FileEntry, IndexSnapshot, Source, VaultKeys } from "./types";
import { allVaultKeys, lookForVault, saveVaultKeys, storeVaultKeys } from "./vault-copies";

/** A small Telegram: messages by number, found by their caption. */
interface Sent {
  messageId: number;
  topicId: number;
  fileName: string;
  caption: string;
  file: Blob;
}
let messages: Sent[] = [];
let nextId = 1;
let offline = false;
let topics: { id: number; title: string }[] = [];
const gone = new Set<number>();
const fake = {
  sendDocument: vi.fn((input: Omit<Sent, "messageId">) => {
    messages.push({ ...input, messageId: nextId });
    return Promise.resolve({ messageId: nextId++ });
  }),
  searchDocuments: vi.fn(({ topicId, query }: { topicId: number; query?: string }) =>
    offline
      ? Promise.reject(new Error("offline"))
      : Promise.resolve({
          nextOffsetId: null,
          items: messages
            .filter((m) => m.topicId === topicId && (!query || m.caption.includes(query)))
            .map((m) => ({ ...m, date: m.messageId, size: m.file.size, mime: null })),
        }),
  ),
  download: vi.fn(({ messageId }: { messageId: number }) => {
    const found = messages.find((m) => m.messageId === messageId);
    if (!found) throw new Error("missing");
    return found.file.stream();
  }),
  deleteMessages: vi.fn((_chat: number, ids: number[]) => {
    messages = messages.filter((m) => !ids.includes(m.messageId));
    return Promise.resolve();
  }),
  getDocuments: vi.fn((_chat: number, ids: number[]) =>
    Promise.resolve(ids.map((id) => (gone.has(id) ? null : { messageId: id }))),
  ),
  pin: vi.fn(() => Promise.resolve()),
  listTopics: vi.fn(() => Promise.resolve(topics)),
  createTopic: vi.fn((_chat: number, title: string) => {
    topics.push({ id: 40 + topics.length, title });
    return Promise.resolve(39 + topics.length);
  }),
};
vi.mock("@/infrastructure/telegram", () => ({
  telegram: () => fake,
  TgAuthError: class TgAuthError extends Error {},
}));

const vault = (salt: string, extra: Partial<VaultKeys> = {}): VaultKeys => ({
  salt,
  iterations: 1,
  byPassword: { iv: "i", data: `p-${salt}` },
  byRecovery: { iv: "i", data: `r-${salt}` },
  createdAt: 1,
  ...extra,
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
  hash: `h-${id}`,
  quick: `q-${id}`,
  parts: [{ chatId: 1, messageId: 500, size: 10 }],
  vault: false,
  uploadedAt: 1,
  trashedAt: null,
  favorite: false,
  ...extra,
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

let user = 4200;
/** Another device of the same person: an empty browser, the same Telegram. */
async function newDevice() {
  user += 1;
  libraryDb(user);
  await setMeta(META.libraryChatId, 1);
  await setMeta(META.systemTopicId, 2);
  await setMeta(META.vaultTopicId, 3);
}
beforeEach(async () => {
  messages = [];
  offline = false;
  topics = [
    { id: 2, title: "⚙️ System" },
    { id: 3, title: VAULT_TOPIC },
  ];
  gone.clear();
  vi.clearAllMocks();
  await newDevice();
});

describe("a vault file's fingerprint", () => {
  it("is in no index backup, not even one from before", async () => {
    await libraryDb().files.bulkPut([file("plain"), file("secret", { vault: true })]);
    await storeVaultKeys([vault("a")]);
    await setMeta("backupHistory", [91, 90]);
    const sent = JSON.stringify(await buildSnapshot());
    expect(sent).toContain("h-plain");
    expect(sent).not.toContain("h-secret");
    expect(sent).not.toContain("q-secret");

    // The first look after the update clears it here too, and the old backups go.
    await syncFromOtherDevices();
    expect(await libraryDb().files.get("secret")).toMatchObject({ hash: null, quick: "" });
    expect(await libraryDb().files.get("plain")).toMatchObject({ hash: "h-plain" });
    expect(await getMeta(META.dirtySince)).toBeTruthy();
    await backupIndex();
    expect(fake.deleteMessages).toHaveBeenCalledWith(1, [91, 90]);
  });

  it("is not taken over from a device with an older app", async () => {
    const theirs = snapshot({ files: [file("secret", { vault: true })] });
    await mergeSnapshot(theirs);
    expect(await libraryDb().files.get("secret")).toMatchObject({ hash: null, quick: "" });
    await newDevice();
    await importSnapshot(theirs);
    expect(await libraryDb().files.get("secret")).toMatchObject({ hash: null, quick: "" });
  });
});

describe("the vault's keys in the Vault topic", () => {
  it("are sent once, and again in place of the old ones after a new password", async () => {
    await storeVaultKeys([vault("a")]);
    await saveVaultKeys();
    await saveVaultKeys();
    expect(messages).toHaveLength(1);
    await storeVaultKeys([vault("a", { passwordAt: 5 })]);
    await saveVaultKeys();
    expect(messages.map((m) => m.messageId)).toHaveLength(1);
    expect(await messages[0]?.file.text()).toContain('"passwordAt":5');
  });

  it("come back when the library is rebuilt from captions alone", async () => {
    await storeVaultKeys([vault("a")]);
    await saveVaultKeys();
    await newDevice();
    expect(await allVaultKeys()).toEqual([]);
    await rebuildFromCaptions(1, topics);
    expect(await allVaultKeys()).toEqual([vault("a")]);
  });

  it("are found before a second vault is made; not being able to look is an error", async () => {
    await storeVaultKeys([vault("a")]);
    await saveVaultKeys();
    await newDevice();
    offline = true;
    await expect(lookForVault()).rejects.toThrow("offline");
    offline = false;
    await lookForVault();
    expect(await allVaultKeys()).toEqual([vault("a")]);
  });

  it("are all kept when two devices each made a vault", async () => {
    await storeVaultKeys([vault("a")]);
    await mergeSnapshot(snapshot({ vault: vault("b"), otherVaults: [vault("c")] }));
    expect((await allVaultKeys()).map((k) => k.salt)).toEqual(["a", "b", "c"]);
    const next = await buildSnapshot();
    expect(next.vault?.salt).toBe("a");
    expect(next.otherVaults?.map((k) => k.salt)).toEqual(["b", "c"]);
  });

  it("merge to the newest password, or to nothing new", () => {
    expect(mergeVaults([vault("a")], [vault("a")])).toBeNull();
    const newer = vault("a", { passwordAt: 9, byPassword: { iv: "i", data: "new" } });
    expect(mergeVaults([vault("a")], [newer])?.[0]?.byPassword.data).toBe("new");
    expect(mergeVaults([newer], [vault("a")])).toBeNull();
  });
});

describe("topics", () => {
  const source = (id: string, kind: Source["kind"], topicId: number | null): Source => ({
    id,
    kind,
    label: "Pictures",
    topicId,
    createdAt: 1,
    lastScanAt: null,
    autoSync: false,
    excludes: [],
  });

  it("with the same title are both kept", async () => {
    topics.push({ id: 7, title: "💻 Pictures" }, { id: 8, title: "💻 Pictures" });
    await libraryDb().sources.bulkPut([source("pc1", "folder", 7), source("pc2", "folder", 8)]);
    await openLibrary();
    expect((await libraryDb().sources.toArray()).map((s) => s.topicId)).toEqual([7, 8]);
  });

  it("hold the vault's files and its keys together", async () => {
    await libraryDb().sources.put(source("vault", "vault", null));
    expect(await ensureSourceTopic(source("vault", "vault", null))).toBe(3);
    expect(fake.createTopic).not.toHaveBeenCalled();
  });
});

describe("two devices using one Telegram copy", () => {
  it("leaves no light copy of a photo another device deleted for good", async () => {
    const light = { chatId: 1, messageId: 60, offset: 0, length: 9 };
    await libraryDb().files.bulkPut([
      file("theirs", { light }),
      file("near", { light: { ...light, offset: 4096 }, parts: [{ chatId: 1, messageId: 501, size: 10 }] }),
    ]);
    await mergeSnapshot(snapshot({ deleted: ["theirs"] }));
    expect(fake.deleteMessages).toHaveBeenCalledWith(1, [60]);
    // The other device's backup still lists the place: it is not taken over.
    await mergeSnapshot(snapshot({ files: [file("near", { light: { ...light, offset: 4096 } })] }));
    expect((await libraryDb().files.get("near"))?.light).toBeUndefined();
  });

  it("keeps the light copy when a lost file only got a new entry", async () => {
    const light = { chatId: 1, messageId: 60, offset: 0, length: 9 };
    await libraryDb().files.put(file("old", { light }));
    await mergeSnapshot(snapshot({ deleted: ["old"], files: [file("new", { light })] }));
    expect(fake.deleteMessages).not.toHaveBeenCalled();
    expect((await libraryDb().files.get("new"))?.light).toEqual(light);
  });

  it("lists a file as missing when the other device deleted the copy for good", async () => {
    await libraryDb().files.bulkPut([file("theirs", { hash: "same" }), file("mine", { hash: "same" })]);
    gone.add(500);
    await mergeSnapshot(snapshot({ deleted: ["theirs"] }));
    expect([...(await lostIds())]).toEqual(["mine"]);
  });

  it("leaves it alone while the copy is there", async () => {
    await libraryDb().files.bulkPut([file("theirs", { hash: "same" }), file("mine", { hash: "same" })]);
    await mergeSnapshot(snapshot({ deleted: ["theirs"] }));
    expect([...(await lostIds())]).toEqual([]);
  });
});
