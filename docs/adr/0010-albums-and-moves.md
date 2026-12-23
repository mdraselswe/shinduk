# 0010. Albums and moving files: index-only changes

**Status:** accepted · **Date:** 2026-12-19

## Context

People want their own albums ("Cox's Bazar 2026") and to tidy files into folders after they are backed up. Shinduk's files live as Telegram messages; a folder is only the path prefix of a file in the local index (ADR 0008). Anything that moved, forwarded or re-uploaded Telegram messages could lose a file.

## Decision

**Nothing on Telegram changes.** Albums and moves only change Shinduk's index (IndexedDB), which is backed up as a snapshot. No Telegram message is moved, deleted, forwarded, re-uploaded or re-captioned. "Rebuild from Telegram" (the last-resort restore from captions) therefore shows files in their upload folder and has no albums; the snapshot is the source of truth.

**Albums are lists.** Dexie version 4 adds `albums` (id, name, coverFileId?, createdAt, updatedAt) and `albumItems` (`[albumId+fileId]`, addedAt). Logic lives in `src/features/albums`. Deleting an album or removing a file from it never touches the file. A file deleted for good leaves every album. Trashed files are hidden from albums and come back on restore.

**Albums screen.** `/app/albums` lists albums with covers; `?id=` opens one (rename, delete, remove with Undo, set cover). "Add to album" reaches the selection bars of Photos and Files through `SelectionToolsContext` (the files feature never imports albums; the page wraps the screen in `AlbumTools`).

**No vault files in albums.** Albums are shown without the vault being unlocked, so a vault file in an album would show what the vault hides. Adding a vault file is refused (silently skipped), whether the vault is unlocked or not.

**Moving files.** "Move to…" in the selection bar (Files and Photos) opens a folder picker that can also make a new folder, then shows an Undo toast. A move changes `files.path` (and `name` when it clashes) in one Dexie transaction; a name already in the target folder becomes `name (2).ext`. Moves stay inside one source and never touch the vault.

**Moving files of a PC folder.** A PC folder mirrors the disk, and its scan matches files by path, so a moved file would be sent again. A moved file keeps its disk path in `originPath` (cleared when moved back there). Scans (`scanFolderSource`), uploads (the "same path" check, via `fileAtDiskPath` and the `[sourceId+originPath]` index) and "Free up space" match the disk by `originPath ?? path`. A new version of a moved file stays where it was moved to; a new file on the disk whose path a moved file now has in Shinduk gets " (2)" and its own `originPath`. Test first: "after a move, a rescan queues nothing" (`src/features/uploader/rescan-after-move.test.ts`). Undo puts each file back unless it was moved again since.

**Renamed or moved on the PC itself.** The scan sees a new path. If the same content (SHA-256) is in that source at a path where the disk has nothing any more, it is the same file: its entry follows (`src/features/uploader/disk-moves.ts`) and keeps its star, albums and Telegram copy. If the old place can't be looked at, or still has the file, it is a second file as before.

**Other devices.** Merging another device's backup used to only add files. Now (`src/features/library/merge.ts`):

- _Albums_ merge by id and are joined (since 2026-12-24): the later name (`namedAt`), the later cover (`coverAt`), and every file from either side, unless it was taken out (`removed`, the last 500 per album) after it was put in. Before, the album changed later won as a whole and the other device's change was lost; that is still the rule for an album without `namedAt`, from an older version of the app. A deleted album leaves a tombstone (`META.deletedAlbums`, `albums.deleted` in the snapshot); it wins over changes older than it, so no backup brings the album back.
- _Files_ get `changedAt`, set when their folder, name, trash or favourite changes (move, folder rename, trash, restore, star, replaced by a new version). For a file both devices have, the newer change wins for those fields only. Since 2026-12-24 each group has its own time (`changed`: place, trash, star, date; `src/features/library/changed.ts`), so a move on one device and a star on another both stay, and dates taken from Google Photos reach other devices. `changedAt` alone counts for all groups, as older versions of the app write it. Bytes, parts and fingerprints are never taken from the other copy, and no file is added twice or dropped by this step (deletion for good stays the `deleted` list). A name the folder already has here gets " (2)". So the worst a wrong merge can do is show a file in the wrong folder, or in the trash, where it can be restored.

- _Sources_ get `changedAt` when renamed or stopped; the newer name wins. "Stop backing up" marks the source (`removedAt`) instead of deleting it: its files keep their folder in Files, and every device, also the one that has the folder, stops looking at it and drops what still waits to upload.
- _The vault's password and recovery key_ are stamped (`passwordAt`, `recoveryAt`) when changed, and the newer of each wins, for the same vault only (same salt). Before, a device kept the old password for good, and a new device could be given the old one. Changes made before the stamps existed can't be told apart and stay per device until changed again.
- _Share links_ are in the index (`shares`), with their keys: whoever can read the index can already read those files. Links to vault files are left out, because the index is not encrypted. A revoked link ends everywhere; links that ended over 30 days ago are not passed on.

**Snapshot stays version 1.** The snapshot gets an optional `albums` field (`{ albums, items }`). Older app versions check `version === 1` and ignore the unknown field, so they still restore files.

## Consequences

- Albums and moves are safe: the worst a bug can do is show a wrong list or folder; every file stays on Telegram.
- Renaming a folder inside a PC folder stays off: moving its files is the way to tidy them.
- A library rebuilt from captions alone loses albums and moves (captions keep the upload path). Index backups (three kept, one per device) make that rare.
