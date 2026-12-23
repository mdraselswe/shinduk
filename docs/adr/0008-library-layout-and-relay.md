# 0008. Library layout in Telegram, the local index, and the share relay

**Status:** accepted · **Date:** 2026-12-17 · **Updated:** 2026-12-24 (vault keys in two places, no fingerprints of vault files, deleting shared copies, share links in Durable Objects)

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

**Vault.** A random AES-256 key, stored only wrapped: by a PBKDF2-SHA256 (600 000 iterations) password key and by a random 160-bit recovery key shown once (Crockford base32). Files are encrypted in 1 MiB AES-GCM chunks (format SHK1) before upload. The index is not encrypted, so it holds no hash and no quick fingerprint of a vault file: either would let anyone who can read the group confirm that a known file is inside. A vault file picked again is recognised by its name (decrypted while the vault is open), size and date; a restore to disk compares with the decrypted file itself.

**The vault's keys are kept in two places.** The wrapped keys are in every index backup and, since 2026-12-24, in their own message in the Vault topic (`shinduk-vault-keys-….json`, `#shinduk-vault-keys`, `src/features/library/vault-copies.ts`). A library rebuilt from captions finds them there; before, its vault files could be listed but never opened. A new vault is made only after the other devices' backups and the Vault topic were really read; when they can't be, setting up stops with a message. Should two vaults exist all the same, both sets of keys are kept (`otherVaults`), and a password opens the one it fits.

**Deleting for good** first merges what other devices backed up, because a file added there may use the same Telegram message; without an answer nothing is deleted. Two devices can still cross: when a merge brings in a deletion, files here that used the same message are looked up on Telegram, and those whose copy is gone join the missing files, to be sent again. Before a new file is pointed at an existing copy, that copy is looked up too (at most once in 10 minutes for each).

**Share relay (Cloudflare Worker, free).** The browser encrypts the file with a random key (kept in the link's `#fragment`, never sent anywhere), splits the ciphertext into ≤ 19 MB pieces and sends them to the Shinduk bot with captions `shk-share:<id>:<n>`. The bot's webhook (the Worker) records the bot-side file ids in the share's own Durable Object (`relay/src/shares.ts`, `ShareObject`). Recipients' browsers fetch pieces through the Worker (Bot API `getFile`, 20 MB limit) and decrypt locally. Expiry is an alarm that deletes the object's records; downloads are counted with tickets that last 6 hours, so a broken download carries on without counting twice. The app says a link is ready only when the relay has every piece. The app deletes the encrypted pieces of ended links from the bot chat. The Worker also checks beta invite codes (KV). Links made before 2026-12-24 are still read from KV; that code can go after 2027-01-31.

## Consequences

- Telegram alone is enough to restore everything; the relay only matters for links.
- A shared file exists twice in Telegram (library + encrypted bot copy) until the link expires.
- KV's free quota (1 000 writes a day) counted one write for each piece, so one big file could use it up; share records moved to Durable Objects, KV keeps the invites.
- Dexie is used directly in `src/features/library/db.ts`: it is the feature's own on-device store, not an outside service, so it doesn't need an `infrastructure/` door.
- A Durable Object handles one request at a time, so pieces are never lost and download limits are exact.
- A device that is never updated keeps its old index backup, with old fingerprints of vault files, in the System topic until somebody deletes that message.
- In static builds the service worker may serve `/app/*` shells from its cache when offline (`SHELL_PRIVATE`). These shells hold no personal data, because everything personal lives in IndexedDB. Sign-out still clears every cache.
