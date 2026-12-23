import {
  baseName,
  changedNow,
  diskPathOf,
  getMeta,
  libraryDb,
  META,
  placeDiskFile,
  setMeta,
  type FileEntry,
} from "@/features/library";
import { fileFromSource, folderHandle } from "./sources";

/**
 * A file renamed or moved on the PC itself. A scan sees a new file at the new
 * place; when the same content is in the library from a place that is empty
 * now, it is that file: it keeps its star, albums and Telegram copy, and only
 * its path follows the disk.
 */

/** More copies of one file than this are not looked at one by one. */
const MAX_LOOKED_AT = 20;

/** Windows and macOS find "photo.jpg" when asked for the old name of "Photo.jpg". */
const ignoresCase = () => /Windows|Mac OS/.test(navigator.userAgent);

/** The library's file with this content whose place on the disk is empty now, if there is one. */
export async function movedOnDisk(
  sourceId: string,
  path: string,
  hash: string,
  usable: (f: FileEntry) => boolean,
): Promise<FileEntry | null> {
  // Without the folder itself nothing can be said about what is in it.
  if (!(await folderHandle(sourceId))) return null;
  const same = await libraryDb().files.where("hash").equals(hash).toArray();
  const here = same.filter((f) => f.sourceId === sourceId && !f.trashedAt && !f.vault && usable(f));
  for (const f of here.slice(0, MAX_LOOKED_AT)) {
    const old = diskPathOf(f);
    if (old !== path && ignoresCase() && old.toLowerCase() === path.toLowerCase()) return f;
    // Not allowed to look is not the same as empty.
    const there = await fileFromSource(sourceId, old).catch(() => undefined);
    if (there === null) return f;
  }
  return null;
}

/** The file follows its new place on the disk. One that was also moved in Shinduk stays where it was put there. */
export async function followOnDisk(file: FileEntry, path: string, modifiedAt: number): Promise<void> {
  const place = file.originPath
    ? { path: file.path, originPath: path === file.path ? undefined : path }
    : { originPath: undefined, ...(await placeDiskFile(file.sourceId, path, undefined)) };
  await libraryDb().files.update(file.id, {
    ...place,
    name: baseName(place.path),
    modifiedAt,
    ...changedNow(file, ["place"], Date.now()),
  });
  if (place.path === file.path) return;
  // Its Telegram caption gets the new path with the others (files/rename-folder.ts).
  const waiting = (await getMeta<string[]>(META.captionEdits)) ?? [];
  await setMeta(META.captionEdits, [...new Set([...waiting, file.id])]);
}
