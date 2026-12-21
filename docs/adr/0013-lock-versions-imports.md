# 0013. App lock, earlier versions, imports from Google Photos and Telegram chats, the whole phone

**Status:** accepted · **Date:** 2026-12-21

## Context

People asked for what other photo and file backups have: a lock on the app, the older copy of a file that changed, a way to bring over Google Photos and the files already in their Telegram chats, and backing up a whole phone without choosing each folder.

## Decision

**App lock** (`src/features/app-lock`). Off by default; turned on in Settings with a PIN of 4–12 digits. Only a PBKDF2 key (200 000 rounds, random salt) that unwraps a random key is kept, in this device's library database, never in the index backup. Five wrong PINs make the next try wait 30 seconds, doubling up to an hour; the count survives a reload. A finger or face may open it too: in the Android app (version 4 and later) through the phone's own `BiometricPrompt`, elsewhere through a passkey on the device (`userVerification: "required"`); nothing is sent anywhere, the device's yes is the answer. On an iPhone the owner's settings choose which app keeps the passkey, and a page can't: Microsoft Authenticator gets offered but refuses it, and the page only hears "no", so there Settings explains how to switch to Apple's Passwords app. It locks when Shinduk opens, and after it was away (another app, the screen off) longer than the chosen time, or idle on screen for five minutes or the chosen time. Nothing of the library is drawn before the first unlock; later the screens stay under a modal `<dialog>` and playing media pauses. Uploads and folder syncing go on while it is locked. With a lock, the Android app shows no picture of itself in the list of open apps. A forgotten PIN: sign out and in again with Telegram's code, which clears the lock. It keeps people who hold an unlocked device out; it encrypts nothing. That is what the vault is for.

**Earlier versions** (`src/features/files/versions.ts`). When a backed-up file changes, the old entry stays, hidden, with `replacedBy` naming the new one (an index on it since database version 7). Its Telegram messages stay too. A file's details list them; "Restore as a copy" puts one back beside the file with its date in the name, using the same messages (nothing is uploaded). The file itself is never swapped, so a folder that keeps in sync doesn't fight it. Versions older than a year, or past the tenth of a file, are deleted for good once a day; deleting a file for good takes its versions with it. Trash no longer lists them. The vault keeps no versions.

**Google Photos** (`src/features/uploader/takeout*.ts`). Google's API isn't used and nobody signs in to Google: the person exports with Google Takeout, unpacks it, and chooses the folder. It becomes a folder source (`takeout: true`, media only, not watched). The scan lists the whole folder first: a photo that is in a year folder and an album folder (same name and size) is uploaded once, from the bigger folder; folder names are in the person's language, so nothing goes by them. After uploads, a background step reads Google's JSON next to each photo (`photoTakenTime`, `favorited`, in any of its names: `.supplemental-metadata.json` cut short, `.json`, numbered copies) and makes a Shinduk album for each album folder.

**Telegram chats** (`src/features/chats`, `/app/chats`). The person's chats are listed, and the photos, files and audio in one can be looked through and searched. Chosen ones are copied into the library by Telegram (`forwardMessages` with `drop_author`): no bytes are sent again and nothing in the chat changes. Copies go to a "Telegram chats" source, a folder per chat, and get Shinduk's caption so the index can be rebuilt. A chat that forbids saving is refused with a message. Nothing is copied by itself.

**The whole phone** (Android app version 4). One Android switch, "All files access" (`MANAGE_EXTERNAL_STORAGE`; Android 10 asks to read storage instead), then a list of the usual folders to tick: Camera, Screenshots, WhatsApp, Telegram, Pictures, Videos, Downloads, Documents, Recordings, Music. A ticked folder is a `file:` address in the app (`Storage.kt`): it is read by its place, never outside it, and only ticked folders are read; `Look.kt` and the background work treat it like a folder chosen in Android's folder window. "Free up space" still asks first. The Play Store allows this permission only for file managers; Shinduk isn't there (ADR 0012).

## Consequences

- New native calls need Android app version 4; the page asks the app's version first (`src/infrastructure/native/finger.ts`, `phone-storage.ts`).
- Old versions take Telegram space for up to a year. Storage counts them with the trash.
- A Takeout photo whose album copy differs (edited in the album only) is uploaded twice: once per folder.
