# Shinduk share relay

A tiny Cloudflare Worker (free plan) that makes share links work for people
without Shinduk. It never sees a file's contents or name: the browser encrypts
everything and the key stays in the link's `#fragment`.

What it does:

- `POST /api/shares` — a signed-in Shinduk user (with a beta invite) registers a share.
- The user's browser sends the encrypted pieces to the bot (`@shinduk_cloud_bot`) with
  the caption `shk-share:<id>:<n>`; Telegram calls `POST /tg/webhook` and the Worker
  keeps each piece's bot file id in the share's own Durable Object (`src/shares.ts`,
  `SHARES` binding). Shares made before 2026-12-24 are in KV until they expire.
- `GET /api/shares/<id>`, `POST …/start`, `GET …/piece/<n>` — the public `/s/` page
  downloads the pieces (≤ 19 MB each, the Bot API limit) and decrypts them in the browser.
- `POST`/`GET /api/invites`, `PATCH`/`DELETE /api/invites/<code>` (admin) and `POST /api/invites/redeem` — the invite-only beta.

Everything expires on its own (an alarm at the link's end; KV TTL for older shares).

## Deploy (once)

Needs a free Cloudflare account and Node. From this folder:

```sh
npx wrangler login
npx wrangler kv namespace create KV        # paste the id into wrangler.toml
npx wrangler secret put BOT_TOKEN          # from @BotFather
npx wrangler secret put WEBHOOK_SECRET     # any long random string
npx wrangler secret put ADMIN_TOKEN        # another long random string, for invites
npx wrangler deploy                        # prints https://shinduk-relay.shojashapta.workers.dev
```

Point the bot at the Worker (one request, `max_connections=1` keeps piece
messages in order):

```sh
curl "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
  --data-urlencode "url=https://shinduk-relay.shojashapta.workers.dev/tg/webhook" \
  --data-urlencode "secret_token=<WEBHOOK_SECRET>" \
  --data-urlencode "max_connections=1" \
  --data-urlencode 'allowed_updates=["message"]'
```

Then set `NEXT_PUBLIC_RELAY_URL=https://shinduk-relay.shojashapta.workers.dev` for the
app build and rebuild.

## Invites

```sh
curl -X POST "https://shinduk-relay.shojashapta.workers.dev/api/invites" \
  -H "Authorization: Bearer <ADMIN_TOKEN>" -H "Content-Type: application/json" \
  -d '{"count": 5, "maxUses": 1, "note": "friends"}'
```

Each code (`SHK-XXXX-XXXX`) works for one Telegram account per use; the same
account can enter it again on another device.

The owner can also do this in the app: **Settings → Invite friends** (shown only to
the account in `NEXT_PUBLIC_OWNER_TELEGRAM_ID`). Paste `ADMIN_TOKEN` there once; it
stays in that browser's localStorage and is forgotten on sign-out. The section uses:

- `GET /api/invites` (admin): every code with its uses, limit, note and who joined with it (Telegram id, name and @username as their app reported them).
- `DELETE /api/invites/<code>` (admin): revoke a code. People who used it keep their
  backups but can no longer make share links.
- `PATCH /api/invites/<code>` (admin): change its note; `{"note": ""}` clears it.

## Guest folders

`src/drops.ts` keeps guest upload folders (docs/adr/0014), one Durable Object per folder (`DROPS` binding, SQLite-backed class `DropObject`, on the free plan). `wrangler deploy` creates it from the `[[migrations]]` block in `wrangler.toml`; nothing else to set up. Making a folder needs an invite, and the bot must already be an admin of the folder's group. Each folder wakes itself (an alarm) to empty its 30-day Trash, to drop pieces no file took and to try again what Telegram did not delete. A closed folder answers its owner only, who can open it again (`POST …/reopen`). A wrong link password makes the next tries wait longer (429 `password_wait`). `POST …/thumbs` with `{"ids": […]}` (at most 50) gives many small pictures in one answer. `X-View` requests are public view links: read only, and only the files the link lists. A link with selfie search (docs/adr/0015) also keeps an index of faces, encrypted by the owner's device: `PUT`/`GET …/views/:id/faces` for the owner, `GET …/faces` for the link; stopping or ending the link deletes it.

## Local development

`npx wrangler dev` serves it at `http://localhost:8787` (the value in `.env.local`).
Tests: `pnpm test` from the repo root runs `relay/src/index.test.ts`.
