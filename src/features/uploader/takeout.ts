"use client";

import { addToAlbum, createAlbum } from "@/features/albums";
import { changedNow, effectiveDate, getMeta, libraryDb, markDirty, setMeta } from "@/features/library";
import { planTakeout, readSidecar, type TakeoutFile, type TakeoutPlan } from "./takeout-plan";

/**
 * Importing Google Photos from a Takeout folder (docs/adr/0013). The folder is
 * a source like any other; the scan leaves out album copies of photos it
 * uploads anyway, and once files are up their date, star and albums are taken
 * from Google's JSON files. What isn't up yet waits for the next round.
 */

interface Pending {
  sidecars: Record<string, string>;
  /** Album name → paths still to put in it. */
  albums: Record<string, string[]>;
  /** Album name → the album made for it here. */
  made: Record<string, string>;
}

const key = (sourceId: string) => `takeout:${sourceId}`;

/** Listed by the scan: plans the import and keeps what is left to do after the uploads. */
export async function startTakeout(sourceId: string, files: readonly TakeoutFile[]): Promise<TakeoutPlan> {
  const plan = planTakeout(files);
  const before = await getMeta<Pending>(key(sourceId));
  await setMeta(key(sourceId), {
    sidecars: { ...before?.sidecars, ...plan.sidecars },
    albums: plan.albums,
    made: before?.made ?? {},
  } satisfies Pending);
  return plan;
}

/**
 * Applies what is known for files that are uploaded by now. `read` gives a
 * file of the folder by its path. Returns how many files changed.
 */
export async function finishTakeout(
  sourceId: string,
  read: (path: string) => Promise<File | null>,
): Promise<number> {
  const pending = await getMeta<Pending>(key(sourceId));
  if (!pending) return 0;
  const db = libraryDb();
  const byPath = async (path: string) =>
    db.files
      .where("[sourceId+path]")
      .equals([sourceId, path])
      .filter((f) => !f.trashedAt)
      .first();

  let changed = 0;
  const sidecars = { ...pending.sidecars };
  for (const [path, json] of Object.entries(sidecars)) {
    const file = await byPath(path);
    if (!file) continue;
    delete sidecars[path];
    const text = await read(json)
      .then((f) => f?.text() ?? null)
      .catch(() => null);
    const facts = text ? readSidecar(text) : null;
    if (!facts) continue;
    const takenAt = facts.takenAt ?? file.takenAt;
    if (takenAt === file.takenAt && (!facts.favorite || file.favorite)) continue;
    await db.files.update(file.id, {
      takenAt,
      date: effectiveDate({ takenAt, modifiedAt: file.modifiedAt }),
      favorite: file.favorite || facts.favorite,
      ...changedNow(file, facts.favorite && !file.favorite ? ["date", "star"] : ["date"], Date.now()),
    });
    changed += 1;
  }

  const albums: Record<string, string[]> = {};
  const made = { ...pending.made };
  for (const [name, paths] of Object.entries(pending.albums)) {
    const ids: string[] = [];
    const waiting: string[] = [];
    for (const path of paths) {
      const file = await byPath(path);
      if (file) ids.push(file.id);
      else waiting.push(path);
    }
    if (waiting.length) albums[name] = waiting;
    if (!ids.length) continue;
    const album = made[name];
    if (!album) made[name] = await createAlbum(name, ids);
    else await addToAlbum(album, ids).catch(() => undefined);
  }

  const left = Object.keys(sidecars).length + Object.keys(albums).length;
  // Still kept when nothing is left: a later scan of the same folder carries on with the same albums.
  await setMeta(key(sourceId), { sidecars, albums, made } satisfies Pending);
  if (changed) await markDirty();
  return left === 0 && changed === 0 ? 0 : changed;
}

/** Is there anything left to apply? */
export async function takeoutWaiting(sourceId: string): Promise<boolean> {
  const pending = await getMeta<Pending>(key(sourceId));
  return Boolean(pending && (Object.keys(pending.sidecars).length || Object.keys(pending.albums).length));
}
