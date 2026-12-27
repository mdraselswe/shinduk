import { telegram } from "@/infrastructure/telegram";
import { getMeta, libraryDb, markDirty, META, setMeta } from "./db";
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
 * long enough (`now`: whatever there is). `stop` is asked before each joined
 * file: hundreds of megabytes can be waiting, and a pause holds for them too.
 * Returns how many went.
 */
export async function sendLights(options: { now?: boolean; stop?: () => boolean } = {}): Promise<number> {
  const db = libraryDb();
  const chatId = await getMeta<number>(META.libraryChatId);
  const topicId = await getMeta<number>(META.systemTopicId);
  if (!chatId || !topicId) return 0;
  await deleteDeadPacks();
  let sent = 0;
  for (;;) {
    if (options.stop?.()) return sent;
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
    const all = await db.transaction("rw", [db.files, db.lights], async () => {
      const latest = await db.files.bulkGet(waiting.map((w) => w.fileId));
      const unwanted = waiting.filter((_, i) => !wants(latest[i])).map((w) => w.fileId);
      if (unwanted.length) {
        await db.lights.bulkDelete(unwanted);
        return false;
      }
      for (const [i, w] of waiting.entries()) {
        const place = places[i];
        if (place) await db.files.update(w.fileId, { light: { chatId, messageId, ...place } });
      }
      await db.lights.bulkDelete(waiting.map((w) => w.fileId));
      return true;
    });
    if (!all) {
      // One was deleted or locked away while they were on their way: its copy may not stay. The others go again.
      await endPacks([{ chatId, messageId }], true);
      await deleteDeadPacks();
      continue;
    }
    await markDirty();
    sent += waiting.length;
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
    await forgetIfGone(light).catch(() => undefined);
    return null;
  }
}

/** A joined file that is gone from Telegram, or (`todo`) still has to be deleted there. */
interface DeadLights {
  chatId: number;
  messageId: number;
  todo?: boolean;
}
const MAX_DEAD = 2000;

export async function deadLights(): Promise<ReadonlySet<number>> {
  return new Set(((await getMeta<DeadLights[]>(META.deadLights)) ?? []).map((d) => d.messageId));
}

/** Another device's backup may still list a place in a file that is gone. Pure. */
export function withoutDeadLight(file: FileEntry, dead: ReadonlySet<number>): FileEntry {
  if (!file.light || !dead.has(file.light.messageId)) return file;
  const { light: _light, ...rest } = file;
  return rest;
}

/** These joined files are no more: their photos open from the originals. `todo`: delete them from Telegram too. */
async function endPacks(packs: readonly Omit<DeadLights, "todo">[], todo: boolean): Promise<void> {
  const db = libraryDb();
  const ids = new Set(packs.map((p) => p.messageId));
  await db.transaction("rw", [db.files, db.meta], async () => {
    const known = (await getMeta<DeadLights[]>(META.deadLights)) ?? [];
    const next = [
      ...known.filter((d) => !ids.has(d.messageId)),
      ...packs.map(({ chatId, messageId }) => ({ chatId, messageId, ...(todo ? { todo } : {}) })),
    ];
    await setMeta(META.deadLights, next.slice(-MAX_DEAD));
    const sharing: string[] = [];
    await db.files.each((f) => {
      if (f.light && ids.has(f.light.messageId)) sharing.push(f.id);
    });
    await db.files.where("id").anyOf(sharing).modify({ light: undefined });
  });
}

/** Deletes the joined files that have to go. What fails is tried again with the next copies sent. */
async function deleteDeadPacks(): Promise<void> {
  const waiting = ((await getMeta<DeadLights[]>(META.deadLights)) ?? []).filter((d) => d.todo);
  for (const [chatId, packs] of Map.groupBy(waiting, (d) => d.chatId)) {
    const ids = new Set(packs.map((d) => d.messageId));
    try {
      await telegram().deleteMessages(chatId, [...ids]);
    } catch (error) {
      console.warn("Light copies not deleted yet:", error);
      continue;
    }
    const now = (await getMeta<DeadLights[]>(META.deadLights)) ?? [];
    await setMeta(
      META.deadLights,
      now.map((d) => (ids.has(d.messageId) ? { chatId: d.chatId, messageId: d.messageId } : d)),
    );
  }
}

/** The copy couldn't be read: if its message is gone, nobody has to ask for it again. */
async function forgetIfGone({ chatId, messageId }: LightPlace): Promise<void> {
  const [found] = await telegram().getDocuments(chatId, [messageId]);
  if (found === null) await endPacks([{ chatId, messageId }], false);
}

/**
 * For files deleted for good: the joined files their copies are in are deleted
 * from Telegram too. The other photos in them lose their light copy and open
 * from their originals. A copy that another file still uses (the same content,
 * or the entry that took a lost file's place) stays.
 */
export async function giveUpLights(doomed: readonly FileEntry[]): Promise<void> {
  const db = libraryDb();
  await db.lights.bulkDelete(doomed.map((f) => f.id));
  const placeOf = (p: LightPlace) => `${String(p.messageId)}:${String(p.offset)}`;
  const places = new Map(doomed.flatMap((f) => (f.light ? [[placeOf(f.light), f.light]] : [])));
  if (!places.size) return;
  const gone = new Set(doomed.map((f) => f.id));
  await db.files.each((f) => {
    if (f.light && !gone.has(f.id)) places.delete(placeOf(f.light));
  });
  if (!places.size) return;
  await endPacks([...new Map([...places.values()].map((p) => [p.messageId, p])).values()], true);
  await deleteDeadPacks();
}
