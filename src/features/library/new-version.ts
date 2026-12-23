import { libraryDb } from "./db";
import type { FileEntry } from "./types";

/**
 * A changed file's new copy (`id`) takes the old one's place: the old one is
 * hidden and kept as an earlier version (ADR 0013; the vault keeps none), and
 * the new one gets its star and its places in albums.
 */
export async function newVersion(old: FileEntry, id: string, at: number): Promise<void> {
  const db = libraryDb();
  await db.transaction("rw", [db.files, db.albums, db.albumItems], async () => {
    // Read again: it may have been starred while the new copy was on its way.
    const favorite = (await db.files.get(old.id))?.favorite ?? old.favorite;
    await db.files.update(
      old.id,
      old.vault ? { trashedAt: at, changedAt: at } : { trashedAt: at, changedAt: at, replacedBy: id },
    );
    if (favorite) await db.files.update(id, { favorite: true });
    const items = await db.albumItems.where("fileId").equals(old.id).toArray();
    await db.albumItems.where("fileId").equals(old.id).delete();
    await db.albumItems.bulkPut(items.map((item) => ({ ...item, fileId: id })));
    for (const { albumId } of items) {
      const album = await db.albums.get(albumId);
      await db.albums.update(albumId, {
        updatedAt: at,
        ...(album?.coverFileId === old.id ? { coverFileId: id } : {}),
      });
    }
  });
}
