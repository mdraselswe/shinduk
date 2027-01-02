# 0014. Guest upload folders

**Status:** accepted · **Date:** 2026-12-22 · **Updated:** 2026-12-24 (closing and reopening, resuming, limits) · 2027-01-02 (small pictures together)

## Context

People want to collect files from someone who has no Shinduk and no Telegram: wedding photos from a guest, documents from a client. The guest should make folders, upload, see, download and delete their own files, in a grid or a list. The owner sees everything, from everyone. Files must stay private: nobody else, not even our relay, should be able to read them.

## Decision

**One private Telegram group per shared folder.** The owner's app makes a supergroup (`createGuestGroup` in `src/infrastructure/telegram`) and adds the Shinduk bot as an admin. The bot posts the guests' pieces there, so the files sit in the owner's own Telegram, like the library. The group is not the library chat: a guest's upload never mixes with the owner's files until the owner copies it in.

**Each guest has their own link and key.** `/g/#<folder>.<guest>.<token>.<key>`. The fragment never reaches a server. The token lets the relay know the guest (it keeps only a hash); the key encrypts every byte, name and folder path the guest sends (SHK1 stream format, `src/lib/crypto.ts`). The owner keeps every guest's key in the library index (`drops`), so only the guest and the owner can read a guest's files. A link may have a password, checked by the relay (salted hash); expiry (7, 30 or 90 days) and space (1, 5 or 20 GB) are set per guest. Revoking a link shuts that guest out at once.

**The relay keeps the folder's records in a Durable Object** (`relay/src/drops.ts`, `DropObject`, SQLite-backed, on the free plan). KV is only eventually consistent and allows 1000 writes a day; a guest uploading a few hundred photos needs every write seen at once. The object holds the folder, guests, pieces, files (encrypted), folders (encrypted) and thumbnails (encrypted, under 100 KB). Uploads stream through the Worker to Telegram's `sendDocument` without being read by our code.

**Small files travel together.** Telegram lets a bot post about 20 messages a minute in a group. Files under 8 MB are encrypted one by one and packed into pieces of up to 19 MB (`drop-transfer.ts`); each file records where its bytes are. Bigger files are cut into 19 MB pieces (the Bot API downloads up to 20 MB). When Telegram says to slow down, the browser waits as long as it asks and goes on.

**Deleting.** A guest deletes only their own files. A deleted file goes to the owner's Trash for 30 days, then the object's alarm removes it, and its Telegram message once no other file uses that piece. The owner can restore or delete for good. Pieces that no file took within a day (an upload that stopped) are removed the same way.

**Closing and reopening** (2026-12-24). Closing stops every guest's and viewer's link. The owner still sees and copies everything, and can open the folder again; links that haven't expired or been revoked then work as before.

**Uploads that break off carry on.** The guest's browser keeps which files are done and which pieces were sent; choosing the same files again sends the rest. Files that are there already are skipped. Links can be given more days or space without a new link.

**Limits that keep the free relay alive.** A guest may have 10 000 files and 2 000 folders, and space is reserved before a piece is sent. After 5 wrong passwords a link makes people wait, longer each time. Messages to delete go into a queue that an alarm works through, 100 at a time, trying again later when Telegram refuses. Reading a file finds its piece through an index kept by the object, not by going through all pieces.

**Small pictures come many at a time** (2027-01-02). `POST /api/drops/<id>/thumbs` takes up to 50 file ids and answers with a line for each picture, so the grid fills as the answer arrives. The app asks for what is on the screen and fills the request with what comes next (`thumb-loader.ts`). Before, each picture was a request of its own plus the browser's CORS question: a folder of 500 photos cost about 1,000 of the free plan's 100,000 requests a day; now about 10 to 20. The price: the browser's own cache no longer keeps these pictures between visits. `GET …/files/<id>/thumb` stays for apps that haven't updated yet.

**Copy to my library** downloads and decrypts a file in the owner's browser and queues it like a picked file, into a folder named after the shared folder.

**Public view links** (added 2026-12-23). The owner can share everything, or chosen folders, with anyone: `/g/#v.<folder>.<view>.<token>.<key>`. The relay keeps a view record (token hash, expiry, optional password) holding the needed senders' keys, encrypted with the link's key. A view link only reads: no upload, delete or new folder. For chosen folders the record lists the file ids, so the relay serves only those files, and only their exact byte ranges within a shared piece. A link for everything shows later uploads too; adding a person re-seals its keys.

## Consequences

- The owner needs the share bot set up (`NEXT_PUBLIC_SHARE_BOT`) and an invite, as for share links.
- Guests' uploads go through our relay. It sees sizes and timing, never content or names.
- Closing a folder shuts every guest out until it is opened again. The group and its messages stay in the owner's Telegram until they delete it there.
- Not built: notifications to the owner when a guest uploads; guests seeing each other's files (a public view link can be given to them).
