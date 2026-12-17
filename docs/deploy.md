# Deploy

Shinduk is a static site (`site.render = "static"`, locked). The build output in `out/` runs on any static host; production is the existing shared hosting at **shinduk.shojashapta.com** (Apache, so the generated `out/.htaccess` applies). Share links need the free relay Worker ([relay/README.md](../relay/README.md)).

## 1. Build

Set the production values in `.env.production.local` (never committed):

```sh
NEXT_PUBLIC_SITE_URL=https://shinduk.shojashapta.com
NEXT_PUBLIC_TELEGRAM_API_ID=…
NEXT_PUBLIC_TELEGRAM_API_HASH=…
NEXT_PUBLIC_TELEGRAM_TEST_MODE=0
NEXT_PUBLIC_RELAY_URL=https://shinduk-relay.shojashapta.workers.dev
NEXT_PUBLIC_SHARE_BOT=shinduk_cloud_bot
```

The API id and hash end up in the browser bundle by design: every Telegram web client ships them. Keep the bot token only in the Worker's secrets.

```sh
pnpm build
```

`out/` now holds the site, `sw.js`, `manifest.webmanifest`, the icons, and `.htaccess` (HTTPS redirect, `application/wasm` type, security headers, caching). Each page carries its own Content-Security-Policy meta tag (`scripts/csp.ts`) with the hashes of its inline scripts; `connect-src` allows only this site, Telegram's web servers and the relay.

## 2. Hosting (subdomain on the existing account)

1. In the hosting panel (cPanel or similar), add the subdomain `shinduk.shojashapta.com` with its own document root (e.g. `~/shinduk.shojashapta.com/`). Keep the other app's folder untouched.
2. DNS: at the domain's registrar/DNS host, add `shinduk` as an `A` record to the hosting server's IP (or a `CNAME` to the main host name, whichever the panel tells you).
3. Turn on free SSL for the subdomain (AutoSSL / Let's Encrypt in the panel).
4. Upload the **contents** of `out/` to the document root, including the hidden `.htaccess`. File Manager → upload a zip → extract works well.

Updating later: build again and replace the files. The service worker picks up the new version on the next visit.

## 3. Relay

Follow [relay/README.md](../relay/README.md): create the KV namespace, set the three secrets, `wrangler deploy`, call `setWebhook`, then create invite codes. Put the Worker URL in `NEXT_PUBLIC_RELAY_URL` and rebuild.

## After the first deploy

- `curl -I https://shinduk.shojashapta.com/` shows the security headers and `http://` redirects to `https://`.
- `/manifest.webmanifest` and `/sw.js` load; Chrome → Install works; on Android the app appears in the share sheet.
- Sign in, back up a small folder, open a photo, make a share link and open it in a private window.
- `/robots.txt` disallows `/app/`.
