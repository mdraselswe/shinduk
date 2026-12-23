# Security baseline

What the starter does, and what each project adds.

## Built in

- **Headers** (`src/config/security.ts`): HSTS, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` (camera, mic, location, payment off), COOP. Sent in both render modes (ADR 0006).
- **Private pages** never enter the offline cache or the sitemap; robots.txt disallows them (ADR 0005). Call `clearOfflineCache()` on sign-out.
- **Secrets** only through `src/config/env.ts` (`serverEnv()`, zod-validated); `NEXT_PUBLIC_*` is public by definition.
- **Input**: validate everything that crosses a boundary (forms, Server Actions, route handlers, webhooks) with zod.

## Per project

- **Content-Security-Policy.** Start in report-only mode, list the origins you really use (analytics, payment, maps, video), then enforce. A strict CSP with nonces needs server mode (`proxy.ts`) and makes pages dynamic; a hash/allow-list CSP works for static.
- **Permissions-Policy.** Turn on what you use, e.g. `camera=(self), microphone=(self)` for video calls, `geolocation=(self)` for "near me".
- **Auth.** Short sessions, rate limits on sign-in and OTP, re-auth for sensitive actions. Authorise on the server for every request (and in the database with row-level security where available), never only in the UI.
- **Audit log** for sensitive data (health, money): who read or changed what, when.
- **Dependencies** stay current automatically (docs/updating.md).

## Shinduk specifics

- **Telegram session** lives only in this browser's IndexedDB (`shinduk-session`); Shinduk has no server that could leak it. Sign-out logs the session out at Telegram and deletes the database; "erase" also deletes the local index.
- **One tab works at a time** (`navigator.locks`), so two tabs never upload the same file twice.
- **Vault:** AES-256-GCM in 1 MiB chunks; the key is wrapped by a PBKDF2 (600 000 rounds) password key and by an HKDF recovery key. Names are encrypted; no hash, fingerprint or thumbnail is stored for vault files, only size, type and date. Backups made before 2026-12-24 did hold fingerprints: each device removes its own old backups after its update. The wrapped keys are in the index backup and in the Vault topic. Names of files moved into the vault leave the upload list, the activity log and the list of links; faces found in them are deleted. Auto-lock after 10 minutes.
- **Share links:** encrypted in the browser with a fresh key that exists only in the link's `#fragment` (never sent to a server). The relay stores only encrypted pieces' Telegram file ids, an owner-secret hash and expiry, all deleted when the link ends.
- **CSP:** per-page meta with script hashes; `connect-src` limited to this site, `*.web.telegram.org` and the relay; no third-party scripts, no analytics.
- **Installed apps** open only the Shinduk site and give their bridge only to it. They read only folders the person chose, and change files there only after a yes that ends by itself; other links open in the normal browser.
- **App lock** (ADR 0013): only a PBKDF2-wrapped check of the PIN is kept, on this device; wrong tries wait longer and longer and survive a reload; finger or face is the device's own check. It hides the app, it encrypts nothing; the vault does that. A forgotten PIN means signing in with Telegram again.
- **Whole-phone backup** reads only the folders ticked in the Android app; a path outside them is refused by the app itself.
- **Copies from Telegram chats** are made by hand only, by Telegram itself; nothing in the chat changes, and chats that forbid saving are respected.
- **Local files are never deleted** automatically. "Free up space" re-hashes each file, looks whether its copy is still on Telegram, lists only exact backed-up copies, and needs the typed word DELETE. Restoring a folder never overwrites a file.
