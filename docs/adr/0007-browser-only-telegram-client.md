# 0007. A static, browser-only Telegram client (mtcute), locked to static mode

**Status:** accepted · **Date:** 2026-12-17

## Context

Shinduk stores a person's files in their own Telegram account. Anything that holds a Telegram session can read the whole account, so where the session lives is the most important security decision. Telefy-style services keep web sessions on their server. The owner also wants only free services, and already has a static web host for `shinduk.shojashapta.com`.

## Decision

- **The Telegram client runs in the browser.** We use [mtcute](https://mtcute.dev) (`@mtcute/web`, MTProto over WebSocket, IndexedDB storage, WASM crypto). The session is created and kept in the browser's IndexedDB; it is never sent to any server we run.
- **Static export only:** `site.render = "static"`, `renderLocked = true`, `host = "other"`. The app has no server code; `out/` is uploaded to the owner's Apache/LiteSpeed host. `scripts/generate-assets.ts` writes an `.htaccess` (security headers, MIME types for `.wasm`, cache rules) next to `_headers`.
- **One vendor door:** mtcute is imported only in `src/infrastructure/telegram/`. Features talk to a small `TelegramGateway` interface, so tests use a fake and a future switch (worker, TDLib) touches one folder.
- **Content-Security-Policy:** static pages can't use nonces, so `scripts/postbuild.ts` hashes every inline script in each HTML file and writes a per-page `<meta http-equiv="Content-Security-Policy">` (`script-src 'self' 'sha256-…' 'wasm-unsafe-eval'`, `connect-src` limited to Telegram's web endpoints and the relay).
- **Share links and invites** need a tiny server; that is a separate Cloudflare Worker (`relay/`, free plan) that only ever sees encrypted bytes (ADR 0008).

## Consequences

- No server can leak sessions, and hosting stays free and simple.
- Background work stops when the tab closes; uploads resume when the app opens again. Phone background sync needs a native wrapper later.
- An XSS bug would expose the session, so: no third-party scripts, strict CSP, no `dangerouslySetInnerHTML` with user data.
- The server-mode build is not maintained for this project (lock).
- The client runs with Telegram updates off (`disableUpdates`), which saves traffic but also hides `updateLoginToken`, the signal that a QR code was scanned. QR sign-in therefore runs on its own short-lived client that takes raw updates (no update processing) and closes when sign-in ends; the normal client then opens the session it saved. Without it the page only noticed a scan when the code expired, up to 30 s later.
