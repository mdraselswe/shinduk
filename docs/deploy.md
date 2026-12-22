# Deploy

Shinduk is a static site (`site.render = "static"`, locked). The build output in `out/` runs on any static host. Production is **Cloudflare Pages** (free), project `shinduk`, served at **https://shinduk.shojashapta.com** (also `https://shinduk.pages.dev`). Pages reads the generated `out/_headers`; `out/.htaccess` is only for Apache hosts. Share links need the free relay Worker ([relay/README.md](../relay/README.md)).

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

`out/` now holds the site, `sw.js`, `manifest.webmanifest`, the icons, `_headers` (security headers, no-cache for `sw.js` and the manifest) and `.htaccess` (for Apache hosts). Each page carries its own Content-Security-Policy meta tag (`scripts/csp.ts`) with the hashes of its inline scripts; `connect-src` allows only this site, Telegram's web servers and the relay.

## 2. Hosting (Cloudflare Pages)

The Cloudflare account is the owner's Shojashapta account. Wrangler for it keeps its login outside the repo, so another Cloudflare login on the same machine stays untouched:

```powershell
$env:XDG_CONFIG_HOME = 'E:\Code\Personal\shinduk-secrets\wrangler-home'
$env:CLOUDFLARE_ACCOUNT_ID = '021e0f91790d6ff221ea52547ff5f054'
npx wrangler pages deploy out --project-name shinduk --branch main --commit-dirty=true
```

Run it from the repo root, not from `relay/` (newer Wrangler reads `relay/wrangler.toml` there and would deploy the relay instead). The project was created once with `wrangler pages project create shinduk --production-branch main --force`: `--force` keeps it on classic Pages, which accepts a custom domain whose DNS lives elsewhere.

Custom domain: Pages → shinduk → Custom domains has `shinduk.shojashapta.com`. The DNS for `shojashapta.com` is at Hostinger, which has a `CNAME` record `shinduk` → `shinduk.pages.dev`. Cloudflare issues the SSL certificate itself.

Updating later: `pnpm build`, then the deploy command. The service worker picks up the new version on the next visit.

On a slow PC, let GitHub build it instead: the **Site build** workflow (`gh workflow run site-build.yml`) builds with the live site's public settings, kept as repository variables (`gh variable list`, the same `NEXT_PUBLIC_*` values as `.env.production.local`), and keeps `out/` as the `site-out` artifact. Download it (`gh run download <run id> -n site-out -D <empty folder>`) and run the deploy command on that folder.

## 3. Relay

Follow [relay/README.md](../relay/README.md): create the KV namespace, set the three secrets, `wrangler deploy`, call `setWebhook`, then create invite codes. Put the Worker URL in `NEXT_PUBLIC_RELAY_URL` and rebuild.

## After the first deploy

- `curl -I https://shinduk.shojashapta.com/` shows the security headers (Pages redirects `http://` to `https://`).
- `/manifest.webmanifest` and `/sw.js` load; Chrome → Install works; on Android the app appears in the share sheet.
- Sign in, back up a small folder, open a photo, make a share link and open it in a private window.
- `/robots.txt` disallows `/app/`.
