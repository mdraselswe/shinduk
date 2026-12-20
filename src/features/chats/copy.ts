"use client";

import {
  baseName,
  buildCaption,
  ensureSourceTopic,
  joinPath,
  kindOf,
  libraryDb,
  logActivity,
  markDirty,
  parentPath,
  requireLibraryChat,
  uniqueName,
  type FileEntry,
  type Source,
} from "@/features/library";
import { telegram, type TgDialog, type TgDocument } from "@/infrastructure/telegram";
import { chatFileName, chatFolder, copyMark } from "./names";

/**
 * Files from the person's other Telegram chats, copied into the library by
 * hand (docs/adr/0013). Telegram copies the message: no bytes are sent again,
 * and nothing in the chat changes.
 */

async function chatsSource(label: string): Promise<Source> {
  const db = libraryDb();
  const existing = await db.sources.where("kind").equals("linked").first();
  if (existing) return existing;
  const source: Source = {
    id: crypto.randomUUID().slice(0, 12),
    kind: "linked",
    label,
    topicId: null,
    createdAt: Date.now(),
    lastScanAt: null,
    autoSync: false,
    excludes: [],
  };
  await db.sources.add(source);
  return source;
}

/** Which of these are in the library already. */
export async function copiedBefore(docs: readonly TgDocument[]): Promise<Set<string>> {
  const marks = docs.map(copyMark);
  const found = await libraryDb().files.where("quick").anyOf(marks).toArray();
  return new Set(found.filter((f) => !f.trashedAt).map((f) => f.quick));
}

const BATCH = 50;

export async function copyFromChat(
  dialog: Pick<TgDialog, "id" | "title">,
  docs: readonly TgDocument[],
  sourceLabel: string,
): Promise<{ copied: number; already: number }> {
  const db = libraryDb();
  const before = await copiedBefore(docs);
  const fresh = docs.filter((d) => !before.has(copyMark(d))).sort((a, b) => a.messageId - b.messageId);
  if (!fresh.length) return { copied: 0, already: docs.length };
  const source = await chatsSource(sourceLabel);
  const topicId = await ensureSourceTopic(source);
  const chatId = await requireLibraryChat();
  const folder = chatFolder(dialog.title);
  const taken = new Set<string>();
  await db.files
    .where("sourceId")
    .equals(source.id)
    .each((f) => {
      if (!f.trashedAt && parentPath(f.path) === folder) taken.add(baseName(f.path));
    });

  let copied = 0;
  for (let i = 0; i < fresh.length; i += BATCH) {
    const batch = fresh.slice(i, i + BATCH);
    const copies = (
      await telegram().copyMessages({
        fromChatId: dialog.id,
        messageIds: batch.map((d) => d.messageId),
        toChatId: chatId,
        topicId,
      })
    )
      .filter((c): c is TgDocument => c !== null)
      .sort((a, b) => a.messageId - b.messageId);
    // Telegram keeps the order; if a message couldn't be copied the rest can't be matched for sure.
    if (copies.length !== batch.length)
      console.warn("Some messages were not copied", batch.length, copies.length);
    for (const [n, copy] of copies.entries()) {
      const from = copies.length === batch.length ? batch[n] : batch.find((d) => d.size === copy.size);
      if (!from) continue;
      const name = uniqueName(chatFileName(from), taken);
      taken.add(name);
      const entry: FileEntry = {
        id: crypto.randomUUID(),
        sourceId: source.id,
        path: joinPath(folder, name),
        name,
        size: from.size,
        mime: from.mime,
        kind: kindOf(name, from.mime),
        modifiedAt: from.date,
        takenAt: null,
        date: from.date,
        hash: null,
        quick: copyMark(from),
        parts: [{ chatId, messageId: copy.messageId, size: from.size }],
        vault: false,
        uploadedAt: Date.now(),
        trashedAt: null,
        favorite: false,
      };
      await db.files.add(entry);
      copied += 1;
      // So the library can be rebuilt from Telegram alone, as for uploads.
      const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Asia/Dhaka" }).format(
        from.date,
      );
      await telegram()
        .editCaption(
          chatId,
          copy.messageId,
          buildCaption(
            { id: entry.id, src: source.id, p: entry.path, s: entry.size, m: entry.modifiedAt },
            when,
          ),
        )
        .catch((error: unknown) => console.warn("Caption not set:", error));
    }
  }
  await logActivity({ kind: "upload", text: `chat:${folder}`, count: copied });
  await markDirty();
  return { copied, already: before.size };
}
