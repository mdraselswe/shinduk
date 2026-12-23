import { features } from "@/config";
import { libraryDb, type FileEntry } from "@/features/library";

/**
 * Photos opened lately stay on this device, so opening one again costs no
 * data. Kept in Cache Storage per account, the oldest leave first. Vault files
 * are never kept. Signing out and "Clear thumbnails" empty it (its name starts
 * with "opened-").
 */

const MiB = 1024 * 1024;

interface Kept {
  size: number;
  /** When it was last opened. */
  at: number;
}
type KeptList = Record<string, Kept>;

/** What has to go, the longest unopened first, to stay within `limit` bytes. Pure, for tests. */
export function tooMuch(list: Readonly<KeptList>, limit: number): string[] {
  let total = Object.values(list).reduce((n, k) => n + k.size, 0);
  const out: string[] = [];
  for (const [id, kept] of Object.entries(list).sort((a, b) => a[1].at - b[1].at)) {
    if (total <= limit) break;
    total -= kept.size;
    out.push(id);
  }
  return out;
}

export const isPhone = () => window.matchMedia("(pointer: coarse)").matches;
const limitBytes = () => {
  const { phoneMB, desktopMB } = features.media.keepOpened;
  return (isPhone() ? phoneMB : desktopMB) * MiB;
};
export const canKeep = (entry: FileEntry) =>
  features.media.keepOpened.enabled && !entry.vault && typeof caches !== "undefined";

const boxName = () => `opened-${libraryDb().name}`;
const address = (id: string) => `/__opened/${encodeURIComponent(id)}`;

function readList(): KeptList {
  try {
    return JSON.parse(localStorage.getItem(`shinduk.${boxName()}`) ?? "{}") as KeptList;
  } catch {
    return {};
  }
}
/** A photo's light copy is kept beside the photo itself, under its own name. */
const LIGHT = "light:";
const keyOf = (id: string, light: boolean) => (light ? `${LIGHT}${id}` : id);
const idOf = (key: string) => (key.startsWith(LIGHT) ? key.slice(LIGHT.length) : key);

/** Is there a copy of this photo on the device? */
export const isKept = (id: string): boolean => readList()[id] !== undefined;
const writeList = (list: KeptList) => localStorage.setItem(`shinduk.${boxName()}`, JSON.stringify(list));

export async function openedCopy(entry: FileEntry, light = false): Promise<Blob | null> {
  if (!canKeep(entry)) return null;
  const key = keyOf(entry.id, light);
  try {
    const list = readList();
    const kept = list[key];
    if (!kept) return null;
    const hit = await (await caches.open(boxName())).match(address(key));
    if (!hit) return null;
    writeList({ ...list, [key]: { ...kept, at: Date.now() } });
    return await hit.blob();
  } catch {
    return null;
  }
}

/** Keeps a picture; when the device has no room (or anything else goes wrong) it is simply not kept. */
export async function keepOpened(entry: FileEntry, blob: Blob, light = false): Promise<void> {
  if (!canKeep(entry) || blob.size > limitBytes() / 4) return;
  const key = keyOf(entry.id, light);
  try {
    const box = await caches.open(boxName());
    await box.put(address(key), new Response(blob, { headers: { "Content-Type": blob.type } }));
    writeList({ ...readList(), [key]: { size: blob.size, at: Date.now() } });
    await tidyOpened();
  } catch (error) {
    console.warn("Opened photo not kept:", error);
  }
}

/** Drops copies of files that left the library, whatever is over the limit, and strays. */
export async function tidyOpened(): Promise<void> {
  if (typeof caches === "undefined" || !(await caches.has(boxName()))) return;
  const box = await caches.open(boxName());
  const stored = new Set((await box.keys()).map((r) => new URL(r.url).pathname));
  const known = Object.entries(readList()).filter(([id]) => stored.has(address(id)));
  const files = await libraryDb().files.bulkGet(known.map(([key]) => idOf(key)));
  const list = Object.fromEntries(known.filter((_, i) => files[i] && !files[i].vault));
  for (const id of tooMuch(list, limitBytes())) delete list[id];
  const wanted = new Set(Object.keys(list).map(address));
  for (const path of stored) if (!wanted.has(path)) await box.delete(path);
  writeList(list);
}

/** Files deleted for good: their copies go too. */
export async function forgetOpened(ids: readonly string[]): Promise<void> {
  if (typeof caches === "undefined" || !(await caches.has(boxName()))) return;
  const box = await caches.open(boxName());
  for (const id of ids) {
    await box.delete(address(id));
    await box.delete(address(keyOf(id, true)));
  }
}

export async function clearOpened(): Promise<void> {
  if (typeof caches === "undefined") return;
  await caches.delete(boxName());
  localStorage.removeItem(`shinduk.${boxName()}`);
}
