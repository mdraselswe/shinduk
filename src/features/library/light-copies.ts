import { telegram } from "@/infrastructure/telegram";
import { getMeta, libraryDb, markDirty, META } from "./db";
import type { FileEntry, LightPlace } from "./types";

/**
 * Light copies of photos (ADR 0015): a JPEG of about 200 KB to look at, so
 * opening a photo doesn't cost the 5 MB of its original. They are made at
 * upload, wait on this device, and go to Telegram some fifty at a time in one
 * file; a photo's entry says where in that file its copy is. A photo without
 * one is shown from its original, as before.
 */

/** In one file on Telegram. */
export const LIGHTS_PER_PACK = 50;
/** Fewer than that go when the oldest has waited this long. */
export const LIGHTS_WAIT_MS = 10 * 60_000;
/** Waiting copies are held on the device; past this many the oldest go without being sent. */
const MAX_WAITING = 2000;

const KiB = 1024;
/** Telegram gives out pieces that start at a multiple of this… */
const STEP = 4 * KiB;
/** …and lie within one of these. */
const SECTION = 1024 * KiB;

/** Where each copy goes in a joined file. Pure, for tests. */
export function planPack(sizes: readonly number[]): {
  places: Omit<LightPlace, "chatId" | "messageId">[];
  size: number;
} {
  let size = 0;
  const places = sizes.map((length) => {
    const offset = size;
    size += Math.ceil(length / STEP) * STEP;
    return { offset, length };
  });
  return { places, size };
}

/**
 * The pieces to ask Telegram for: each a power of two of at least 4 KB, within
 * one section of 1 MB. Rounded up to 32 KB, so a copy takes a few questions,
 * not a dozen. Pure, for tests.
 */
export function piecesFor(offset: number, length: number): { offset: number; limit: number }[] {
  const out: { offset: number; limit: number }[] = [];
  let at = offset;
  let left = Math.ceil(length / (8 * STEP)) * 8 * STEP;
  while (left > 0) {
    const room = Math.min(left, SECTION - (at % SECTION));
    const limit = 2 ** Math.floor(Math.log2(room));
    out.push({ offset: at, limit });
    at += limit;
    left -= limit;
  }
  return out;
}

/** Keeps a new photo's light copy until it is sent. Best-effort: without it the photo opens from its original. */
export async function keepLight(fileId: string, blob: Blob): Promise<void> {
  const { lights } = libraryDb();
  await lights.put({ fileId, blob, at: Date.now() });
  const over = (await lights.count()) - MAX_WAITING;
  if (over > 0) await lights.bulkDelete(await lights.orderBy("at").limit(over).primaryKeys());
}

const wants = (file: FileEntry | undefined): file is FileEntry =>
  file !== undefined && !file.vault && !file.light && !file.trashedAt;

/**
 * Sends the waiting copies when there are enough of them, or they have waited
 * long enough (`now`: whatever there is). Returns how many went.
 */
export async function sendLights(options: { now?: boolean } = {}): Promise<number> {
  const db = libraryDb();
  const chatId = await getMeta<number>(META.libraryChatId);
  const topicId = await getMeta<number>(META.systemTopicId);
  if (!chatId || !topicId) return 0;
  let sent = 0;
  for (;;) {
    const waiting = await db.lights.orderBy("at").limit(LIGHTS_PER_PACK).toArray();
    const files = await db.files.bulkGet(waiting.map((w) => w.fileId));
    // Deleted meanwhile, moved into the vault, or it has one already.
    const useless = waiting.filter((_, i) => !wants(files[i])).map((w) => w.fileId);
    if (useless.length) {
      await db.lights.bulkDelete(useless);
      continue;
    }
    const [first] = waiting;
    if (!first) return sent;
    const due = options.now || waiting.length >= LIGHTS_PER_PACK || Date.now() - first.at >= LIGHTS_WAIT_MS;
    if (!due) return sent;
    const { places, size } = planPack(waiting.map((w) => w.blob.size));
    const body = new Blob(
      waiting.flatMap(({ blob }) => [blob, new Uint8Array(Math.ceil(blob.size / STEP) * STEP - blob.size)]),
    );
    const { messageId } = await telegram().sendDocument({
      chatId,
      topicId,
      file: body,
      fileName: `shinduk-light-${String(first.at)}.bin`,
      fileSize: size,
      mime: "application/octet-stream",
      caption: "🖼️ Small copies of photos, so Shinduk opens them with little data. Please keep this message.",
    });
    let used = 0;
    await db.transaction("rw", [db.files, db.lights], async () => {
      const latest = await db.files.bulkGet(waiting.map((w) => w.fileId));
      for (const [i, file] of latest.entries()) {
        const place = places[i];
        if (!place || !wants(file)) continue;
        await db.files.update(file.id, { light: { chatId, messageId, ...place } });
        used += 1;
      }
      await db.lights.bulkDelete(waiting.map((w) => w.fileId));
    });
    // Every photo in it was deleted while it was on its way.
    if (used === 0) await telegram().deleteMessages(chatId, [messageId]);
    else await markDirty();
    sent += used;
  }
}

/** The photo's light copy, from this device or Telegram; null when it has none, or it can't be had. */
export async function lightCopy(entry: FileEntry): Promise<Blob | null> {
  if (entry.vault) return null;
  const db = libraryDb();
  const here = await db.lights.get(entry.id);
  if (here) return here.blob;
  const { light } = entry;
  if (!light) return null;
  try {
    const pieces = await Promise.all(
      piecesFor(light.offset, light.length).map((piece) =>
        telegram().downloadChunk({ chatId: light.chatId, messageId: light.messageId, ...piece }),
      ),
    );
    const bytes = new Uint8Array(await new Blob(pieces.map((p) => new Uint8Array(p))).arrayBuffer()).subarray(
      0,
      light.length,
    );
    // Not a whole JPEG: whatever is there, it isn't this photo's copy.
    if (bytes.length !== light.length || bytes[0] !== 0xff || bytes[1] !== 0xd8)
      throw new Error("light-damaged");
    return new Blob([bytes], { type: "image/jpeg" });
  } catch (error) {
    console.warn("Light copy not read:", error);
    return null;
  }
}

/**
 * For files deleted for good: the joined files their copies are in are to be
 * deleted from Telegram too. The other photos in them lose their light copy
 * and open from their originals. Returns the messages to delete.
 */
export async function giveUpLights(doomed: readonly FileEntry[]): Promise<LightPlace[]> {
  const db = libraryDb();
  await db.lights.bulkDelete(doomed.map((f) => f.id));
  const packs = new Map(doomed.flatMap((f) => (f.light ? [[f.light.messageId, f.light]] : [])));
  if (!packs.size) return [];
  const sharing: string[] = [];
  const gone = new Set(doomed.map((f) => f.id));
  await db.files.each((f) => {
    if (f.light && packs.has(f.light.messageId) && !gone.has(f.id)) sharing.push(f.id);
  });
  await db.files.where("id").anyOf(sharing).modify({ light: undefined });
  return [...packs.values()];
}
