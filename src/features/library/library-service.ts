import { telegram, type TelegramGateway } from "@/infrastructure/telegram";
import { parseCaption } from "./caption";
import { effectiveDate } from "./dates";
import { libraryDb, logActivity, META, getMeta, setMeta } from "./db";
import { kindOf, mimeOf } from "./kinds";
import { baseName } from "./paths";
import type { FileEntry, IndexSnapshot, Source, VaultKeys } from "./types";

export const LIBRARY_TITLE = "Shinduk Library";
export const LIBRARY_MARKER = "shinduk-library:v1";
const LIBRARY_DESCRIPTION = `Your Shinduk backup. Please don't delete or rename this group or its topics. ${LIBRARY_MARKER}`;
export const SYSTEM_TOPIC = "⚙️ System";
export const VAULT_TOPIC = "🔐 Vault";
export const PHONE_TOPIC = "📱 Phone";
const INDEX_TAG = "#shinduk-index";
const KEEP_BACKUPS = 3;

export interface LibraryInfo {
  chatId: number;
  systemTopicId: number;
  restored: "none" | "snapshot" | "captions";
}

const gw = (): TelegramGateway => telegram();

async function ensureTopic(chatId: number, title: string, metaKey: string, existing: Map<string, number>) {
  const saved = await getMeta<number>(metaKey);
  if (saved) return saved;
  const id = existing.get(title) ?? (await gw().createTopic(chatId, title));
  await setMeta(metaKey, id);
  return id;
}

/**
 * Finds or creates the library group and its system topics, and restores the
 * index on a fresh device. Safe to call on every start.
 */
export async function openLibrary(
  onStep?: (step: "finding" | "creating" | "restoring") => void,
  options: { create?: boolean } = {},
): Promise<LibraryInfo | null> {
  let chatId = await getMeta<number>(META.libraryChatId);
  let restored: LibraryInfo["restored"] = "none";
  const empty = (await libraryDb().files.count()) === 0 && (await libraryDb().sources.count()) === 0;

  if (!chatId) {
    onStep?.("finding");
    chatId = (await gw().findChatByDescriptionMarker(LIBRARY_TITLE, LIBRARY_MARKER)) ?? undefined;
    if (!chatId && options.create === false) return null;
    if (!chatId) {
      onStep?.("creating");
      chatId = await gw().createForumGroup(LIBRARY_TITLE, LIBRARY_DESCRIPTION);
      await logActivity({ kind: "signin", text: "library.created" });
    }
    await setMeta(META.libraryChatId, chatId);
  }

  const topics = new Map((await gw().listTopics(chatId)).map((t) => [t.title, t.id]));
  const systemTopicId = await ensureTopic(chatId, SYSTEM_TOPIC, META.systemTopicId, topics);

  if (empty) {
    onStep?.("restoring");
    restored = await restoreIndex(chatId, systemTopicId, topics);
  }
  return { chatId, systemTopicId, restored };
}

export async function ensureNamedTopic(kind: "vault" | "phone"): Promise<number> {
  const chatId = await requireLibraryChat();
  const key = kind === "vault" ? META.vaultTopicId : META.phoneTopicId;
  const title = kind === "vault" ? VAULT_TOPIC : PHONE_TOPIC;
  const saved = await getMeta<number>(key);
  if (saved) return saved;
  const topics = new Map((await gw().listTopics(chatId)).map((t) => [t.title, t.id]));
  return ensureTopic(chatId, title, key, topics);
}

export async function requireLibraryChat(): Promise<number> {
  const chatId = await getMeta<number>(META.libraryChatId);
  if (!chatId) throw new Error("Library not ready");
  return chatId;
}

/** Topic for a backup source; created the first time a source uploads. */
export async function ensureSourceTopic(source: Source): Promise<number> {
  if (source.topicId) return source.topicId;
  const chatId = await requireLibraryChat();
  const icon = source.kind === "device" ? "📱" : source.kind === "vault" ? "🔐" : "💻";
  const topicId = await gw().createTopic(chatId, `${icon} ${source.label}`.slice(0, 128));
  await libraryDb().sources.update(source.id, { topicId });
  return topicId;
}

// ── snapshot backup ──────────────────────────────────────────────────────────

async function gzip(text: string): Promise<Blob> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).blob();
}

async function gunzip(stream: ReadableStream<Uint8Array>): Promise<string> {
  const gunzipper = new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>;
  return new Response(stream.pipeThrough(gunzipper)).text();
}

export async function buildSnapshot(): Promise<IndexSnapshot> {
  const db = libraryDb();
  const inviteCode = await getMeta<string>(META.inviteCode);
  return {
    format: "shinduk-index",
    version: 1,
    exportedAt: Date.now(),
    libraryChatId: await requireLibraryChat(),
    sources: await db.sources.toArray(),
    files: await db.files.toArray(),
    vault: (await getMeta<VaultKeys>(META.vaultKeys)) ?? null,
    ...(inviteCode ? { inviteCode } : {}),
  };
}

/** Uploads the index to the System topic, pins it and removes older backups. */
export async function backupIndex(): Promise<void> {
  const chatId = await requireLibraryChat();
  const topicId = await getMeta<number>(META.systemTopicId);
  if (!topicId) return;
  const snapshot = await buildSnapshot();
  const blob = await gzip(JSON.stringify(snapshot));
  const stamp = new Date(snapshot.exportedAt).toISOString().replace(/[:.]/g, "-");
  const doc = await gw().sendDocument({
    chatId,
    topicId,
    file: blob,
    fileName: `shinduk-index-${stamp}.json.gz`,
    fileSize: blob.size,
    mime: "application/gzip",
    caption: `⚙️ Shinduk index backup · ${String(snapshot.files.length)} files\n${INDEX_TAG}\nKeep this message: Shinduk restores your folders from it.`,
  });
  await gw().pin(chatId, doc.messageId);

  const history = (await getMeta<number[]>("backupHistory")) ?? [];
  const next = [doc.messageId, ...history];
  const stale = next.slice(KEEP_BACKUPS);
  await setMeta("backupHistory", next.slice(0, KEEP_BACKUPS));
  if (stale.length)
    await gw()
      .deleteMessages(chatId, stale)
      .catch(() => undefined);
  await setMeta(META.lastBackupAt, snapshot.exportedAt);
  await setMeta(META.lastBackupMessageId, doc.messageId);
  await setMeta(META.dirtySince, null);
}

async function restoreIndex(
  chatId: number,
  systemTopicId: number,
  topics: Map<string, number>,
): Promise<LibraryInfo["restored"]> {
  const { items } = await gw().searchDocuments({
    chatId,
    topicId: systemTopicId,
    query: INDEX_TAG,
    limit: 20,
  });
  const latest = items
    .filter((d) => d.fileName?.startsWith("shinduk-index-"))
    .sort((a, b) => b.date - a.date)[0];
  if (latest) {
    try {
      const text = await gunzip(gw().download({ chatId, messageId: latest.messageId }));
      const snapshot = JSON.parse(text) as IndexSnapshot;
      if (snapshot.format === "shinduk-index" && snapshot.version === 1) {
        await importSnapshot(snapshot);
        await setMeta("backupHistory", [latest.messageId]);
        await logActivity({ kind: "signin", text: "library.restored", count: snapshot.files.length });
        return "snapshot";
      }
    } catch {
      // Fall through to rebuilding from captions.
    }
  }
  const rebuilt = await rebuildFromCaptions(chatId, topics);
  return rebuilt > 0 ? "captions" : "none";
}

export async function importSnapshot(snapshot: IndexSnapshot): Promise<void> {
  const db = libraryDb();
  await db.transaction("rw", [db.files, db.sources, db.meta], async () => {
    await db.sources.bulkPut(snapshot.sources.map((s) => ({ ...s, lastScanAt: null })));
    await db.files.bulkPut(snapshot.files);
    if (snapshot.vault) await setMeta(META.vaultKeys, snapshot.vault);
    if (snapshot.inviteCode) await setMeta(META.inviteCode, snapshot.inviteCode);
  });
}

/** Last resort: reads every Shinduk caption in the library group and rebuilds the index. */
export async function rebuildFromCaptions(chatId: number, topics: Map<string, number>): Promise<number> {
  const db = libraryDb();
  const byFile = new Map<string, FileEntry>();
  const sources = new Map<string, Source>();
  for (const [title, topicId] of topics) {
    if (title === SYSTEM_TOPIC) continue;
    let offsetId = 0;
    for (;;) {
      const page = await gw().searchDocuments({ chatId, topicId, offsetId, limit: 100 });
      for (const doc of page.items) {
        const meta = parseCaption(doc.caption);
        if (!meta) continue;
        if (!sources.has(meta.src)) {
          sources.set(meta.src, {
            id: meta.src,
            kind: title === VAULT_TOPIC ? "vault" : title === PHONE_TOPIC ? "device" : "folder",
            label: title.replace(/^\S+\s/, ""),
            topicId,
            createdAt: doc.date,
            lastScanAt: null,
            autoSync: false,
            excludes: [],
          });
        }
        const entry = byFile.get(meta.id) ?? {
          id: meta.id,
          sourceId: meta.src,
          path: meta.p,
          name: baseName(meta.p),
          size: meta.s,
          mime: mimeOf(meta.p, doc.mime),
          kind: kindOf(meta.p, doc.mime),
          modifiedAt: meta.m,
          takenAt: meta.t ?? null,
          date: effectiveDate({ takenAt: meta.t ?? null, modifiedAt: meta.m }),
          hash: meta.h ?? null,
          quick: "",
          parts: [],
          vault: meta.e === 1,
          uploadedAt: doc.date,
          trashedAt: null,
          favorite: false,
        };
        entry.parts[meta.pi ?? 0] = { chatId, messageId: doc.messageId, size: doc.size };
        byFile.set(meta.id, entry);
      }
      if (page.nextOffsetId === null) break;
      offsetId = page.nextOffsetId;
    }
  }
  const complete = [...byFile.values()].filter((f) => f.parts.every(Boolean));
  await db.sources.bulkPut([...sources.values()]);
  await db.files.bulkPut(complete);
  if (complete.length) await logActivity({ kind: "signin", text: "library.rebuilt", count: complete.length });
  return complete.length;
}

/** Settings → "Rebuild from Telegram": re-reads every caption and merges what it finds. */
export async function rebuildLibrary(): Promise<number> {
  const chatId = await requireLibraryChat();
  const topics = new Map((await gw().listTopics(chatId)).map((t) => [t.title, t.id]));
  return rebuildFromCaptions(chatId, topics);
}
