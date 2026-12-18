# 0008. Library layout in Telegram, the local index, and the share relay

**Status:** accepted · **Date:** 2026-12-17

## Context

Files must stay organised (folders and dates), survive a lost device, avoid duplicates, keep original quality, and be shareable with people who don't use Telegram, all without a paid backend.

## Decision

**Telegram layout.** One private supergroup with Topics, "Shinduk Library", created on first sign-in and found again by a marker in its description (`shinduk-library:v1`). One topic per backup source ("💻 PC · Photos", "📱 Phone"), plus "⚙️ System" (index backups) and "🔐 Vault". Every file is sent as a **document** (never compressed) with a caption: two readable lines and one `sk1:` line carrying JSON metadata (id, source, path, size, dates, hash, part). Files larger than the account's limit (2 000 MiB free, 4 000 MiB Premium, minus a margin) are split into evenly sized parts named `name.part2of3`.

**Local index.** IndexedDB (Dexie): `files`, `sources`, `handles` (folder handles, never exported), `queue`, `activity`, `meta`. Folder and date views are computed from `files`. After each batch of changes the whole index (minus handles and queue) is gzipped and uploaded to the System topic and pinned; a new device restores from the newest pinned backup, or rebuilds from captions if none exists.

**Duplicates.** A quick fingerprint (size + SHA-256 of the first and last 64 KiB) finds candidates; the full SHA-256 decides. A file whose content is already in the library is not uploaded again.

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
