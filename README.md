# Shinduk

A free, private backup for your PC and phone files, stored in **your own Telegram account**. Web PWA, invite-only beta. Live at <https://shinduk.shojashapta.com>.

> Shinduk is not affiliated with Telegram. It is an independent client that uses the official Telegram API.

## What it does

- **Folder backup from a PC** (Chrome/Edge): pick folders once; Shinduk remembers them, uploads new and changed files while it is open, and keeps the folder layout.
- **By itself**: the desktop app (Windows, macOS, Linux) and the Android app back up chosen folders with no window open, and carry on after the internet or the device was off ([docs/apps.md](docs/apps.md)).
- **Phone backup**: pick photos and videos (sorted into `year/month`), or share files into the installed app from the share sheet.
- **Organised library**: one private Telegram group "Shinduk Library" with a topic per source; the browser keeps an index (folders, dates, thumbnails) and backs it up to Telegram, so a new device restores it.
- **Browse**: folder view with search, filters and sorting; a photo timeline by month; a viewer for photos (HEIC too), video (streamed), audio, PDF and text.
- **Get it back**: a whole folder goes back where it was or into any folder, with everything in it, or as a ZIP. Doing it again carries on after a break.
- **Checked**: once a week Shinduk looks whether every file is still on Telegram, and can send missing ones again.
- **Share anywhere**: send files to any app (WhatsApp, Messenger…) through the system share sheet, or make an end-to-end encrypted link that expires (1/7/30 days, optional password and download limit).
- **Vault**: files encrypted in the browser before upload, with a password and a recovery key.
- **Safe by default**: duplicates are skipped by hash; nothing is ever deleted from your PC or phone unless you ask. Optional "free up space" asks you to type DELETE first.
- **Big files**: split automatically at Telegram's 2 GB (4 GB with Premium) limit and joined again on download.

No server stores your files or your Telegram session. The only server part is a tiny Cloudflare Worker for share links ([relay/](relay/README.md)), which sees only encrypted pieces.

## Stack

Built from **next-starter**: Next.js 16 (static export) · React 19 · TypeScript 6 strict · Tailwind CSS 4 · shadcn/ui on Base UI · zod 4 · Vitest · Playwright + axe. Telegram: [mtcute](https://mtcute.dev) in the browser. Local data: Dexie (IndexedDB). Decisions: [docs/adr/0007](docs/adr/0007-browser-only-telegram-client.md), [0008](docs/adr/0008-library-layout-and-relay.md), [0009](docs/adr/0009-people-on-device.md). Faces: [Human](https://github.com/vladmandic/human) (MIT), on the device. Text in scans: [Tesseract](https://github.com/naptha/tesseract.js) (Apache-2.0), on the device ([0016](docs/adr/0016-scanning-and-reading-text.md)).

## Run it

Needs Node 24+ and pnpm. Telegram API credentials come from <https://my.telegram.org> (API development tools).

```sh
pnpm install
cp .env.example .env.local   # fill in NEXT_PUBLIC_TELEGRAM_API_ID / _HASH
pnpm dev                     # http://localhost:3000/app/
```

`NEXT_PUBLIC_TELEGRAM_TEST_MODE=1` uses Telegram's test servers and shows a "test account" button, so you can try everything without your real account.

| Command                       | What it does                                                      |
| ----------------------------- | ----------------------------------------------------------------- |
| `pnpm dev`                    | Dev server                                                        |
| `pnpm build`                  | Static build in `out/` (with `.htaccess`, CSP and service worker) |
| `pnpm check`                  | Typecheck, lint, format, unit tests, build. Run before committing |
| `pnpm test` / `pnpm test:e2e` | Unit tests / Playwright + axe on the built site                   |

Deploy: [docs/deploy.md](docs/deploy.md).

## Folder map

```text
src/
  app/[locale]/(site)/   public pages: landing, privacy, /s (share download), /dev
  app/[locale]/app/      the app: overview, files, photos, upload, vault, shares, trash, settings
  features/
    session/             sign-in, invite gate, leader tab, background tasks
    library/             IndexedDB index, captions, the Telegram library group, index backup
    uploader/            sources (folders, phone), queue, upload engine, free-up-space
    files/               downloads, streaming, viewer, file grid, files/photos/trash screens
    vault/               keys, encryption, vault screen
    share/               encrypted links, share dialog, shares screen, public download
    shell/               app shell, upload dock, overview, settings
  infrastructure/telegram/  the only place that talks to mtcute
  infrastructure/native/    what the installed apps give the page
  config/  content/  i18n/  components/  hooks/  lib/
desktop/                 Electron app
android/                 Android app
relay/                   Cloudflare Worker for share links and invites
scripts/                 build helpers (assets, service worker, CSP, .htaccess)
```

## Docs

[Product spec](docs/01-product-spec.md) · [Design direction](docs/05-design-direction.md) · [Configuration](docs/configuration.md) · [Structure](docs/structure.md) · [Design system](docs/design-system.md) · [Security](docs/security.md) · [Deploy](docs/deploy.md) · [Apps](docs/apps.md) · [ADRs](docs/adr/) · [AGENTS.md](AGENTS.md)

## Bangla quick guide

- **Chalate:** `pnpm install`, tarpor `.env.local` e Telegram API ID/hash din, tarpor `pnpm dev`. Browser e `http://localhost:3000/app/` khulun.
- **Test korte:** `.env.local` e `NEXT_PUBLIC_TELEGRAM_TEST_MODE=1` din. Telegram er test server e "test account" diye shob kichu try korte parben, asol account e kichu jabe na.
- **Deploy:** [docs/deploy.md](docs/deploy.md) dekhun. `pnpm build` er por `out/` folder ta hosting e upload korlei hobe.
