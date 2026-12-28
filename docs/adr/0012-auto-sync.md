# 0012. Auto sync: uploads that look after themselves, and thin native shells

**Status:** accepted · **Date:** 2026-12-19

## Context

Chosen folders on a PC or an Android phone should back up by themselves whenever there is any internet, and carry on after the connection drops or the device was off. Nobody should have to press a button. A web page can't do all of that: it stops when its window closes, and Android forgets its folder access.

Sync is one way, from the device to Shinduk. Nothing is downloaded to other devices by itself, and deleting a file on the device keeps it in Shinduk.

## Decision

**One engine.** The upload engine in `src/features/uploader` stays the only one. Native shells open the same web app and add only what a page can't have: starting with the device, staying alive in the background, and lasting folder access.

**Uploads carry on half-way.** Files over 10 MB are sent by our own loop (`src/infrastructure/telegram/resumable-upload.ts`), which writes down how far it got (`QueueItem.resume`). The checkpoint is used only for the same content (SHA-256, or the fingerprint and date while the hash is still being made; ADR 0008). Telegram keeps the parts of an unfinished file for "several minutes to several hours", so:

- a checkpoint older than 6 hours is not used;
- when Telegram says parts are missing (`UploadExpiredError`), the file starts again in 256 MiB pieces. A finished piece is a message and never expires, so a file of any size gets through a poor connection in the end;
- finished pieces are kept across restarts. If the file changes or is taken out of the queue, its pieces are deleted from Telegram; no library file ever pointed to them.

Vault files are encrypted afresh each time and always start again. They are picked by hand, not synced.

**A bad connection never fails a file.** Network errors and stalls put the file back in the queue with a growing wait (30 s to 15 min, `retryAt`). Coming online clears the wait. While the browser says it is offline the queue waits (`holding: "offline"`).

**Folders are looked through when it matters** (`src/features/uploader/folder-sync.ts`): at start, when a folder is added or gets its access back, on a change reported by `FileSystemObserver`, when the internet returns, after the computer slept, and every 15 minutes. A look also:

- leaves files changed in the last 5 seconds (still being written) for the next look;
- tries files that failed over an hour ago again;
- drops waiting files that are gone from the disk;
- goes past a subfolder it may not open instead of stopping there.

**Many folders are chosen at once.** Choosing a folder lists the folders in it, all ticked; what is unticked goes into `Source.skipFolders`. They stay one source with one topic, so a folder with 100 folders doesn't make 100 topics. A folder that is in a source already never becomes a second one, and a scan leaves out folders that are kept in sync on their own.

**The backup is checked.** Once a week, or when asked, `src/features/backup-check` asks Telegram for every message, 100 at a time, without downloading anything. Only a clear "not there", twice, counts as missing. A missing file is sent again from this device if it is still here. It gets a new id and the old one counts as deleted, which is how other devices learn of it.

**Changing files on the device is asked for each time.** The apps keep only the right to read a folder. Deleting backed-up files and putting a folder back each need a new yes, and that right ends by itself. Before anything is deleted the file is hashed again and its copy is looked up on Telegram. Putting files back never overwrites anything, and a file is checked before it counts as restored.

**Computers get an Electron app, Android phones a WebView app** ([docs/apps.md](../apps.md)). Both open the live site. Electron because Chromium's folder handles and workers behave there exactly as in the browser the engine was written for. The phone app hands its folders to the page in the shape of the browser's own (`src/infrastructure/native`), so nothing in the engine forks; hashing and thumbnails are done by the phone.

**The phone opens the page only when there is something to do** (`Look.kt`). Android wakes the app every hour and after any change in shared storage, also outside the chosen folders. The app then lists the chosen folders itself (names, sizes, dates) and compares them with how they were at the last complete backup. The same: no page, no connection, no notification. "Complete" is what the page says with `synced` (`waiting: 0`); as soon as the page has files to send, the app forgets the last look, so a closed app never leaves them waiting. Files that came in while a backup was running are looked for once more before it ends. Once a day the page opens anyway, for failed files and anything a listing can't show.

**iPhones have no app.** Installing one outside the App Store needs a paid Apple account or a new signature every week. They keep the web app, which backs up while it is open. Safari gets picked photos ready one by one and, when one fails, drops the whole pick and sends the page the same `cancel` as a tap on Cancel. A picker that was open 20 seconds or more and brought nothing therefore shows a message (`src/lib/file-picker.ts`).

**A big backup goes on when Android ends its turn** (app 0.5.0). Android gives background work a few minutes to some hours. When the time is up and bytes were sent in it, the app asks for the next turn at once instead of waiting an hour. A page that crashed is opened again, up to three times in a turn. On Android 10, which has no "All files access", the whole-phone backup uses the older storage permission instead. The back button first closes what is open in the page (`window.shindukBack`, `src/infrastructure/native/back.ts`), and leaves the app only when nothing is.

**Apps are downloaded from GitHub releases**, unsigned on computers, and not through any store.

## Consequences

- Windows, macOS and Android warn once about an app they don't know.
- A phone maker's battery saver can still stop the Android app. What was missed is sent the next time it runs.

- Retry buttons remain for phone picks, which have no folder to look at again.
- Pieces of 256 MiB show as `name.part1of6` in Telegram itself; inside Shinduk it is one file, as with any split file.
- A crash between Telegram accepting a message and the index being written can still leave one unused message behind, as before.
