# 0008. Library layout in Telegram, the local index, and the share relay

**Status:** accepted · **Date:** 2026-12-17 · **Updated:** 2026-12-20 (backing up only changes, reading files once)

## Context

Files must stay organised (folders and dates), survive a lost device, avoid duplicates, keep original quality, and be shareable with people who don't use Telegram, all without a paid backend.

## Decision

**Telegram layout.** One private supergroup with Topics, "Shinduk Library", created on first sign-in and found again by a marker in its description (`shinduk-library:v1`). One topic per backup source ("💻 PC · Photos", "📱 Phone"), plus "⚙️ System" (index backups) and "🔐 Vault". Every file is sent as a **document** (never compressed) with a caption: two readable lines and one `sk1:` line carrying JSON metadata (id, source, path, size, dates, hash, part). Files larger than the account's limit (2 000 MiB free, 4 000 MiB Premium, minus a margin) are split into evenly sized parts named `name.part2of3`.

**Local index.** IndexedDB (Dexie): `files`, `sources`, `handles` (folder handles, never exported), `queue`, `activity`, `meta`. Folder and date views are computed from `files`. After each batch of changes the index (minus handles and queue) is gzipped and uploaded to the System topic; a new device restores from the newest backup, or rebuilds from captions if none exists.

**Backing up the index** (`backupIndex`, `src/features/library/file-changes.ts`). One new photo must not send the whole list again (about 3 MB at 20 000 photos). So there are two kinds of backup:

- **whole** (`shinduk-index-…`, `#shinduk-index`, pinned, the last 3 kept): the first one, then after 7 days, after changes to more than 2 000 files or a fifth of the library, and when somebody presses "Back up now";
- **changes** (`shinduk-changes-…`, `#shinduk-changes`, the last 2 kept): every file changed since this device's last whole backup, the ids of files no longer in the list, and the small parts (folders, albums, people, links, deleted ids) complete. Each one replaces the one before, so whole + newest changes is always everything.

Which files changed is written down by a Dexie middleware in the same transaction as the change itself, so no code that writes to `files` has to think of it. Other devices read a device's whole backup once, and after that only its changes. An app version from before this ignores the changes and sees them with the next whole backup.

**Duplicates.** A quick fingerprint (size + SHA-256 of the first and last 64 KiB) finds candidates; the full SHA-256 decides. A file whose content is already in the library is not uploaded again.

**A file is read once** where that is possible. Up to 10 MB it is read into memory, hashed there and sent from there. A bigger one whose quick fingerprint nobody in the library has can't be a duplicate, so it is sent at once and hashed from the very bytes that are sent; its caption, written after the last byte, carries the hash. The checkpoint of a cut upload keeps the unfinished hash too, and is used only if size, fingerprint and date are still the same. The whole file is still hashed first when the fingerprint is known, when the file is split into several messages (the first caption goes out before the last byte is read), for the vault, and in the Android app, where the phone does it itself without passing the bytes to the page.

**Renaming folders.** A rename changes the index at once. The renamed files' captions are then edited in the background, one message about every second, so the path in `sk1:` stays true and a rebuild from captions keeps the new names. The waiting list lives in `meta.captionEdits` and survives a restart. A duplicate that shares another file's message keeps that file's caption. A PC backup folder can rename only itself (its topic gets the new title); folders inside it mirror the disk and are renamed on the PC.

**Vault.** A random AES-256 key, stored only wrapped: by a PBKDF2-SHA256 (600 000 iterations) password key and by a random 160-bit recovery key shown once (Crockford base32). Files are encrypted in 1 MiB AES-GCM chunks (format SHK1) before upload.

**Share relay (Cloudflare Worker, free).** The browser encrypts the file with a random key (kept in the link's `#fragment`, never sent anywhere), splits the ciphertext into ≤ 19 MB pieces and sends them to the Shinduk bot with captions `shk-share:<id>:<n>`. The bot's webhook (the Worker) records the bot-side file ids in KV. Recipients' browsers fetch pieces through the Worker (Bot API `getFile`, 20 MB limit) and decrypt locally. Expiry and download limits are enforced with KV TTL and download tickets. The Worker also checks beta invite codes.

## Consequences

- Telegram alone is enough to restore everything; the relay only matters for links.
- A shared file exists twice in Telegram (library + encrypted bot copy) until the link expires.
- KV's free write quota (1 000/day) bounds how many shares a day the beta can create; fine for invite-only use.
- Dexie is used directly in `src/features/library/db.ts`: it is the feature's own on-device store, not an outside service, so it doesn't need an `infrastructure/` door.
- Share pieces are recorded under their own KV keys (`piece:<id>:<n>`). KV is eventually consistent, so a read-modify-write of one record per share could lose pieces. Download limits are counted the same eventually-consistent way, so they are approximate within about a minute.
- In static builds the service worker may serve `/app/*` shells from its cache when offline (`SHELL_PRIVATE`). These shells hold no personal data, because everything personal lives in IndexedDB. Sign-out still clears every cache.
