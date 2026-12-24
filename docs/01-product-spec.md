# Product spec — Shinduk

## Problem

People keep years of photos, videos and documents on a PC and a phone. Paid cloud storage is expensive, and Telegram already gives every account free, unlimited cloud storage (2 GB per file, 4 GB with Premium). But Telegram is a chat app: files dumped into Saved Messages are impossible to browse, have no folders, lose their original dates, and get compressed when sent as photos.

Shinduk turns a person's own Telegram account into an organised, private backup drive: real folders, a date timeline, original quality, resumable uploads, sharing, and a password-locked vault, all in a web app (PWA) that runs in the browser and never sends the Telegram session to our server.

## Users

- **Primary:** a person in Bangladesh with a PC and an Android phone who wants a free, organised backup of personal files (family photos, videos, documents, work files).
- **Secondary:** their invited friends and family during the invite-only beta.

## MVP (beta) — user stories + acceptance criteria

1. **Sign in with Telegram.** Phone number → code sent to the Telegram app → two-step password if set; or scan a QR code from the Telegram app.
   - Session is stored only in the browser (IndexedDB, not encrypted: whoever can open the browser profile can use it; the app lock hides the screen). Our server never receives it.
   - Sign-out ends the Telegram session. Erasing what is kept on the device is a choice in the dialog, which says what stays.
2. **Invite-only beta.** A valid invite code is needed before sign-in. Codes are checked offline (signed codes); the owner can mint codes.
3. **Library setup.** On first sign-in Shinduk creates one private "Shinduk Library" supergroup with Topics, plus a System topic for the index backup. Nothing else in the account is touched.
4. **Back up PC folders (Chrome/Edge desktop).** Pick one or more folders, or one folder and tick which of the folders in it are backed up; Shinduk remembers them (persistent permission), scans them, and uploads every file as a document (original quality). While it is open it rescans and uploads new and changed files automatically; the desktop app does so in the tray, from the moment the computer starts.
   - Exclude rules (defaults: `node_modules`, `.git`, `Thumbs.db`, `desktop.ini`, `*.tmp`, `~$*`), editable.
   - Never deletes local files automatically. Optional "free up space" (desktop, and the Android app) only behind a warning + confirm dialog, for files whose copy on Telegram was just confirmed.
5. **Upload from phone.** The Android app backs up chosen folders by itself, also when it is closed ([ADR 0012](adr/0012-auto-sync.md)). In the browser: pick photos, videos or files (or a folder where supported); share from the gallery into Shinduk (Android share target). Reminder on open: "new files since last backup".
6. **Resumable, reliable uploads.** Queue with pause/resume/cancel, parallel parts, live speed and time left, retry with back-off, flood-wait handling, resume after reload. Files over the account's limit are split into parts and shown as one file.
7. **No duplicates.** Same content is never uploaded twice (size + quick fingerprint, then SHA-256).
8. **Organised two ways.** Folder view mirrors the original folder tree; Date view groups by month, with a jump to any month, using EXIF/video metadata, then file modified time.
9. **Browse, search, sort, filter.** Grid and list; filter by type (photo, video, audio, document, archive, other); sort by name, date, size; instant search across names and paths; ⌘K command palette.
10. **Preview and stream.** Images (including HEIC), video and audio streaming with seeking, PDF and text preview; thumbnails cached locally.
11. **Download.** Single files and multi-select; large files stream straight to disk where the browser allows. A whole folder goes back where it was or into a chosen folder, with the folders in it, or as a ZIP.
12. **Share anywhere.** Native share sheet with the actual file (Facebook, WhatsApp, Messenger, email…); or a share link: end-to-end encrypted (key in the URL fragment), optional password, expiry 1/7/30 days (default 7), optional download limit. Recipients need no Telegram account.
13. **Private vault.** Password-locked folder; files encrypted on the device (AES-256-GCM) before upload. Recovery key shown once at setup; optional copy to Saved Messages with a warning.
14. **Linked chats.** Browse files of any of your chats, groups or channels read-only and copy them into the library.
15. **Trash.** Deleting moves to Trash. It never empties itself: files stay until the person deletes them for good, and can be restored any time before.
16. **Restore on a new device.** Signing in on another device restores the full folder tree from the index backup in Telegram.
    **Backup check.** Once a week, and on request, every file's message is looked up on Telegram; missing files are listed and sent again when they are still on the device.
17. **Dashboard.** Totals by type, recent activity, backup sources and their status.
18. **Bangla and English**, light and dark, installable PWA, works from 360 px.

## Later (V2, V3)

- Face grouping (on-device ML)
- Telegram Premium-aware 4 GB parts, multiple Telegram accounts
- Paid Pro tier, public sign-up

## Non-goals

- Hosting files on our own servers
- Collaboration, document editing (earlier versions of a file are kept: [ADR 0013](adr/0013-lock-versions-imports.md))
- Automatically deleting the user's local files

## Non-functional requirements

- **Privacy:** the Telegram session never leaves the browser; no analytics, ads or third-party scripts; strict CSP.
- **Free to run:** static hosting on the owner's existing host; share relay on Cloudflare Workers free plan.
- **Performance:** first load towards 200 KB JS on the landing page (282 KB on 2026-12-24, about 130 of it React and Next.js); the app shell loads the Telegram client lazily.
- **Accessibility:** keyboard and screen-reader friendly, reduced motion respected, WCAG AA contrast.
- **Reliability:** an upload is marked done only after Telegram confirms it; the index is backed up after every change batch.

## Success measures

- Owner backs up the whole PC photo library without a single failed or duplicated file.
- A file shared by link opens on a phone without Telegram in under 5 s for a 10 MB file.
- Invited beta users finish onboarding (sign-in → first folder backed up) in under 3 minutes.
