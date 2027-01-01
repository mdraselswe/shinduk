/**
 * Shinduk relay — a Cloudflare Worker (free plan) that does two small jobs:
 *
 * 1. Share links. The sharer's browser encrypts a file, splits it into pieces
 *    of at most 19 MB and sends them to the Shinduk bot in Telegram. Telegram
 *    tells this Worker (webhook) the bot-side file ids. Recipients then fetch
 *    the encrypted pieces through the Worker and decrypt them in their browser.
 *    The Worker never sees a key, a file name or a plaintext byte.
 * 2. Beta invites. Invite codes are checked and counted here.
 *
 * Storage: each share is a Durable Object of its own (relay/src/shares.ts) and
 * ends by itself; invites are in one KV namespace. Shares made before
 * 2026-12-24 are still in KV, where each expires within 30 days: the code for
 * them ("older shares" below) can go after 2027-01-31.
 */

import { UNKNOWN, type CreateShareBody } from "./shares";

/** The part of Cloudflare's KV binding we use (kept local so the Worker needs no type package). */
export interface KV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options: { prefix: string; limit?: number }): Promise<{ keys: { name: string }[] }>;
}

/** Cloudflare's Durable Object namespace, as much of it as we use. */
export interface DropNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

export interface Env {
  KV: KV;
  /** Guest upload folders (relay/src/drops.ts); missing until it is deployed. */
  DROPS?: DropNamespace;
  /** Share links (relay/src/shares.ts); missing: they are kept in KV as before. */
  SHARES?: DropNamespace;
  BOT_TOKEN: string;
  WEBHOOK_SECRET: string;
  ADMIN_TOKEN: string;
  /** Comma-separated origins allowed to call the API, e.g. "https://shinduk.shojashapta.com,http://localhost:3000" */
  ALLOWED_ORIGINS: string;
  /** Telegram Bot API base, overridable for tests. */
  TELEGRAM_API?: string;
}

export interface ShareRecord {
  id: string;
  ownerTgId: number;
  ownerSecretHash: string;
  manifest: string;
  pieces: number;
  expiresAt: number;
  maxDownloads: number | null;
  downloads: number;
  hasPassword: boolean;
  createdAt: number;
}

interface InviteRecord {
  maxUses: number;
  uses: number;
  /** Telegram user ids that redeemed it; the same person may redeem again on another device. */
  users?: number[];
  /** Who joined with it, as their app reported it (shown to the owner only). */
  members?: InviteMember[];
  note?: string;
  createdAt: number;
}

interface InviteMember {
  id: number;
  name: string | null;
  username: string | null;
  joinedAt: number;
}

const ID_RE = /^[A-Za-z0-9_-]{22}$/;
const MAX_PIECES = 2000; // 38 GB — far above anything a browser will encrypt
const MAX_DAYS = 30;
const TICKET_TTL = 6 * 3600;

const shareKey = (id: string) => `share:${id}`;
const ticketKey = (t: string) => `ticket:${t}`;
const inviteKey = (code: string) => `invite:${code.toUpperCase()}`;
const pieceKey = (id: string, n: number) => `piece:${id}:${String(n)}`;

async function getJson<T>(env: Env, key: string): Promise<T | null> {
  const text = await env.KV.get(key);
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

async function readBody<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

// ── helpers ──────────────────────────────────────────────────────────────────

function cors(env: Env, request: Request): Record<string, string> {
  const origin = request.headers.get("Origin") ?? "";
  const allowed = env.ALLOWED_ORIGINS.split(",").map((o) => o.trim());
  return allowed.includes(origin)
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
        "Access-Control-Allow-Headers":
          "Content-Type, Authorization, X-Owner-Secret, X-Ticket, X-Invite, X-Guest, X-Guest-Pass, X-View, Range",
        "Access-Control-Expose-Headers": "Content-Length, Content-Range",
        "Access-Control-Max-Age": "86400",
        Vary: "Origin",
      }
    : { Vary: "Origin" };
}

function json(data: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(bytes = 18): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...data))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function readShare(env: Env, id: string): Promise<ShareRecord | null> {
  if (!ID_RE.test(id)) return null;
  const record = await getJson<ShareRecord>(env, shareKey(id));
  if (!record || record.expiresAt < Date.now()) return null;
  return record;
}

async function writeShare(env: Env, record: ShareRecord): Promise<void> {
  await env.KV.put(shareKey(record.id), JSON.stringify(record), { expirationTtl: ttlFor(record) });
}

async function receivedPieces(env: Env, r: ShareRecord): Promise<number> {
  const { keys } = await env.KV.list({ prefix: `piece:${r.id}:`, limit: 1000 });
  return keys.length;
}
const ttlFor = (r: ShareRecord) => Math.max(60, Math.ceil((r.expiresAt - Date.now()) / 1000));
const downloadsLeft = (r: ShareRecord) =>
  r.maxDownloads === null ? null : Math.max(0, r.maxDownloads - r.downloads);

function publicShare(r: ShareRecord, received: number) {
  return {
    id: r.id,
    manifest: r.manifest,
    pieces: r.pieces,
    ready: received >= r.pieces,
    received,
    expiresAt: r.expiresAt,
    hasPassword: r.hasPassword,
    downloadsLeft: downloadsLeft(r),
  };
}

function telegramApi(env: Env): string {
  return env.TELEGRAM_API ?? "https://api.telegram.org";
}

async function botCall<T>(env: Env, method: string, body: unknown): Promise<T | null> {
  const res = await fetch(`${telegramApi(env)}/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data: { ok: boolean; result?: T } = await res.json();
  return data.ok && data.result !== undefined ? data.result : null;
}

// ── share API ────────────────────────────────────────────────────────────────

function validCreate(body: unknown): body is CreateShareBody {
  if (typeof body !== "object" || body === null) return false;
  const b = body as Record<string, unknown>;
  return (
    typeof b.id === "string" &&
    ID_RE.test(b.id) &&
    typeof b.ownerTgId === "number" &&
    Number.isSafeInteger(b.ownerTgId) &&
    typeof b.ownerSecret === "string" &&
    b.ownerSecret.length >= 20 &&
    typeof b.manifest === "string" &&
    b.manifest.length < 8192 &&
    typeof b.pieces === "number" &&
    Number.isInteger(b.pieces) &&
    b.pieces >= 1 &&
    b.pieces <= MAX_PIECES &&
    typeof b.expiresInDays === "number" &&
    b.expiresInDays >= 1 &&
    b.expiresInDays <= MAX_DAYS &&
    (b.maxDownloads === null ||
      (typeof b.maxDownloads === "number" && b.maxDownloads >= 1 && b.maxDownloads <= 1000)) &&
    typeof b.hasPassword === "boolean"
  );
}

/** Asks the share's own Durable Object; null when it has none (an older share, or no binding). */
async function inShare(env: Env, id: string, path: string, init: RequestInit = {}): Promise<Response | null> {
  if (!env.SHARES) return null;
  const res = await env.SHARES.get(env.SHARES.idFromName(id)).fetch(
    new Request(`https://share/${path}`, init),
  );
  return res.headers.has(UNKNOWN) ? null : res;
}

function withHeaders(res: Response, h: Record<string, string>): Response {
  const out = new Response(res.body, res);
  for (const [name, value] of Object.entries(h)) out.headers.set(name, value);
  return out;
}

/** Only beta members (a redeemed invite code) may create shares. */
async function hasInvite(env: Env, request: Request): Promise<boolean> {
  const code = (request.headers.get("X-Invite") ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9-]{6,32}$/.test(code)) return false;
  const invite = await getJson<InviteRecord>(env, inviteKey(code));
  return Boolean(invite && invite.uses > 0);
}

async function createShare(env: Env, request: Request, h: Record<string, string>): Promise<Response> {
  if (!(await hasInvite(env, request))) return json({ error: "invite" }, 403, h);
  const body = await readBody<unknown>(request);
  if (!validCreate(body)) return json({ error: "invalid" }, 400, h);
  const made = await inShare(env, body.id, "create", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (made) return withHeaders(made, h);
  if (await env.KV.get(shareKey(body.id))) return json({ error: "exists" }, 409, h);
  const now = Date.now();
  const record: ShareRecord = {
    id: body.id,
    ownerTgId: body.ownerTgId,
    ownerSecretHash: await sha256Hex(body.ownerSecret),
    manifest: body.manifest,
    pieces: body.pieces,
    expiresAt: now + body.expiresInDays * 86_400_000,
    maxDownloads: body.maxDownloads,
    downloads: 0,
    hasPassword: body.hasPassword,
    createdAt: now,
  };
  await writeShare(env, record);
  return json(publicShare(record, 0), 201, h);
}

async function startDownload(env: Env, id: string, h: Record<string, string>): Promise<Response> {
  const record = await readShare(env, id);
  if (!record) return json({ error: "not_found" }, 404, h);
  if ((await receivedPieces(env, record)) < record.pieces) return json({ error: "not_ready" }, 409, h);
  const left = downloadsLeft(record);
  if (left === 0) return json({ error: "limit_reached" }, 410, h);
  record.downloads += 1;
  await writeShare(env, record);
  const ticket = randomToken();
  await env.KV.put(ticketKey(ticket), id, { expirationTtl: TICKET_TTL });
  return json({ ticket, pieces: record.pieces }, 200, h);
}

async function getPiece(env: Env, request: Request, id: string, n: number, h: Record<string, string>) {
  const ticket = request.headers.get("X-Ticket") ?? new URL(request.url).searchParams.get("t") ?? "";
  if (!ticket || (await env.KV.get(ticketKey(ticket))) !== id) return json({ error: "ticket" }, 403, h);
  const record = await readShare(env, id);
  if (!record) return json({ error: "not_found" }, 404, h);
  const fileId = n < record.pieces ? await env.KV.get(pieceKey(id, n)) : null;
  if (!fileId) return json({ error: "no_piece" }, 404, h);
  const file = await botCall<{ file_path?: string }>(env, "getFile", { file_id: fileId });
  if (!file?.file_path) return json({ error: "telegram" }, 502, h);
  const upstream = await fetch(`${telegramApi(env)}/file/bot${env.BOT_TOKEN}/${file.file_path}`);
  if (!upstream.ok || !upstream.body) return json({ error: "telegram" }, 502, h);
  const headers = new Headers({
    ...h,
    "Content-Type": "application/octet-stream",
    "Cache-Control": "no-store",
  });
  const length = upstream.headers.get("Content-Length");
  if (length) headers.set("Content-Length", length);
  return new Response(upstream.body, { status: 200, headers });
}

async function deleteShare(
  env: Env,
  request: Request,
  id: string,
  h: Record<string, string>,
): Promise<Response> {
  const record = await readShare(env, id);
  if (!record) return json({ ok: true }, 200, h);
  const secret = request.headers.get("X-Owner-Secret") ?? "";
  if (!timingSafeEqual(await sha256Hex(secret), record.ownerSecretHash))
    return json({ error: "forbidden" }, 403, h);
  await env.KV.delete(shareKey(id));
  for (let n = 0; n < record.pieces; n += 1) await env.KV.delete(pieceKey(id, n));
  return json({ ok: true }, 200, h);
}

// ── Telegram webhook ─────────────────────────────────────────────────────────

interface TgUpdate {
  message?: {
    message_id: number;
    from?: { id: number };
    chat: { id: number };
    caption?: string;
    text?: string;
    document?: { file_id: string; file_size?: number };
  };
}

export const SHARE_CAPTION = /^shk-share:([A-Za-z0-9_-]{22}):(\d{1,4})$/;

async function webhook(env: Env, request: Request): Promise<Response> {
  const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
  if (!env.WEBHOOK_SECRET || !timingSafeEqual(secret, env.WEBHOOK_SECRET))
    return new Response("forbidden", { status: 403 });
  const update = await readBody<TgUpdate>(request);
  const msg = update?.message;
  if (!msg?.from) return new Response("ok");

  const match = msg.document && msg.caption ? SHARE_CAPTION.exec(msg.caption.trim()) : null;
  if (match?.[1] && match[2] && msg.document) {
    const index = Number(match[2]);
    const told = await inShare(env, match[1], "received", {
      method: "POST",
      body: JSON.stringify({ from: msg.from.id, n: index, fileId: msg.document.file_id }),
    });
    // Not written down: Telegram sends the message again.
    if (told && told.status >= 500) return new Response("again", { status: 500 });
    if (told) return new Response("ok");
    const record = await readShare(env, match[1]);
    if (record && record.ownerTgId === msg.from.id && index < record.pieces) {
      await env.KV.put(pieceKey(record.id, index), msg.document.file_id, { expirationTtl: ttlFor(record) });
    }
    return new Response("ok");
  }

  if (msg.text?.startsWith("/start")) {
    await botCall(env, "sendMessage", {
      chat_id: msg.chat.id,
      text:
        "Shinduk share bot.\n\nThis bot only carries encrypted pieces of files you share from the Shinduk app. " +
        "It cannot read them. Open Shinduk to back up and share your files.",
    });
  }
  return new Response("ok");
}

// ── invites ──────────────────────────────────────────────────────────────────

/** The display name and @username the app sends with a redeem, trimmed and length-capped. */
function memberInfo(body: { name?: unknown; username?: unknown } | null) {
  const name = typeof body?.name === "string" ? body.name.replace(/\s+/g, " ").trim().slice(0, 64) : "";
  const username = typeof body?.username === "string" ? body.username.trim().replace(/^@/, "") : "";
  return { name: name || null, username: /^[A-Za-z0-9_]{4,32}$/.test(username) ? username : null };
}

async function redeemInvite(env: Env, request: Request, h: Record<string, string>): Promise<Response> {
  const body = await readBody<{ code?: unknown; tgId?: unknown; name?: unknown; username?: unknown }>(
    request,
  );
  const code = typeof body?.code === "string" ? body.code.trim().toUpperCase() : "";
  const tgId = typeof body?.tgId === "number" && Number.isSafeInteger(body.tgId) ? body.tgId : null;
  if (!/^[A-Z0-9-]{6,32}$/.test(code)) return json({ error: "invalid" }, 400, h);
  const invite = await getJson<InviteRecord>(env, inviteKey(code));
  if (!invite) return json({ error: "invalid" }, 404, h);
  const users = invite.users ?? [];
  const info = memberInfo(body);
  const members = invite.members ?? [];
  if (tgId !== null && users.includes(tgId)) {
    // A member opening the app again: keep their name current (one write only when it changed).
    const known = members.find((m) => m.id === tgId);
    if (!known || known.name !== info.name || known.username !== info.username) {
      const joinedAt = known?.joinedAt ?? Date.now();
      invite.members = [...members.filter((m) => m.id !== tgId), { id: tgId, ...info, joinedAt }];
      await env.KV.put(inviteKey(code), JSON.stringify(invite));
    }
    return json({ ok: true, code }, 200, h);
  }
  if (invite.uses >= invite.maxUses) return json({ error: "used" }, 410, h);
  invite.uses += 1;
  if (tgId !== null) {
    invite.users = [...users, tgId];
    invite.members = [...members, { id: tgId, ...info, joinedAt: Date.now() }];
  }
  await env.KV.put(inviteKey(code), JSON.stringify(invite));
  return json({ ok: true, code }, 200, h);
}

const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
function newInviteCode(): string {
  const data = crypto.getRandomValues(new Uint8Array(8));
  const chars = [...data].map((b) => CODE_ALPHABET.charAt(b % CODE_ALPHABET.length)).join("");
  return `SHK-${chars.slice(0, 4)}-${chars.slice(4)}`;
}

function isAdmin(env: Env, request: Request): boolean {
  const auth = request.headers.get("Authorization") ?? "";
  return Boolean(env.ADMIN_TOKEN) && timingSafeEqual(auth, `Bearer ${env.ADMIN_TOKEN}`);
}

/** Every invite, newest first (admin), with who joined with it. */
async function listInvites(env: Env, request: Request, h: Record<string, string>): Promise<Response> {
  if (!isAdmin(env, request)) return json({ error: "forbidden" }, 403, h);
  const { keys } = await env.KV.list({ prefix: "invite:", limit: 1000 });
  const invites = (
    await Promise.all(
      keys.map(async ({ name }) => {
        const record = await getJson<InviteRecord>(env, name);
        return record
          ? {
              code: name.slice("invite:".length),
              maxUses: record.maxUses,
              uses: record.uses,
              note: record.note ?? null,
              createdAt: record.createdAt,
              // Members who joined before names were recorded show only their Telegram id.
              members: (record.users ?? []).map(
                (id) =>
                  record.members?.find((m) => m.id === id) ?? {
                    id,
                    name: null,
                    username: null,
                    joinedAt: null,
                  },
              ),
            }
          : null;
      }),
    )
  )
    .filter((invite) => invite !== null)
    .sort((a, b) => b.createdAt - a.createdAt);
  return json({ invites }, 200, h);
}

/** Revoke a code (admin). People who used it can no longer make share links. */
async function deleteInvite(
  env: Env,
  request: Request,
  code: string,
  h: Record<string, string>,
): Promise<Response> {
  if (!isAdmin(env, request)) return json({ error: "forbidden" }, 403, h);
  const key = inviteKey(code);
  if (!(await env.KV.get(key))) return json({ error: "not_found" }, 404, h);
  await env.KV.delete(key);
  return json({ ok: true }, 200, h);
}

/** Changes a code's note (admin). An empty note clears it. */
async function updateInvite(
  env: Env,
  request: Request,
  code: string,
  h: Record<string, string>,
): Promise<Response> {
  if (!isAdmin(env, request)) return json({ error: "forbidden" }, 403, h);
  const body = await readBody<{ note?: unknown }>(request);
  if (typeof body?.note !== "string" && body?.note !== null) return json({ error: "invalid" }, 400, h);
  const key = inviteKey(code);
  const invite = await getJson<InviteRecord>(env, key);
  if (!invite) return json({ error: "not_found" }, 404, h);
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 200) : "";
  const next: InviteRecord = { ...invite };
  delete next.note;
  if (note) next.note = note;
  await env.KV.put(key, JSON.stringify(next));
  return json({ ok: true }, 200, h);
}

async function createInvites(env: Env, request: Request, h: Record<string, string>): Promise<Response> {
  if (!isAdmin(env, request)) return json({ error: "forbidden" }, 403, h);
  const body = await readBody<{ count?: unknown; maxUses?: unknown; note?: unknown }>(request);
  const count = Math.min(50, Math.max(1, Number(body?.count ?? 1) || 1));
  const maxUses = Math.min(1000, Math.max(1, Number(body?.maxUses ?? 1) || 1));
  const note = typeof body?.note === "string" ? body.note.slice(0, 200) : undefined;
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const code = newInviteCode();
    const record: InviteRecord = { maxUses, uses: 0, createdAt: Date.now(), ...(note ? { note } : {}) };
    await env.KV.put(inviteKey(code), JSON.stringify(record));
    codes.push(code);
  }
  return json({ codes }, 201, h);
}

// ── guest folders ────────────────────────────────────────────────────────────

/** Hands the request to the folder's own Durable Object; making a folder needs an invite. */
async function toDrop(
  env: Env,
  request: Request,
  id: string,
  path: string,
  h: Record<string, string>,
): Promise<Response> {
  if (!env.DROPS) return json({ error: "not_found" }, 404, h);
  if (path === `/api/drops/${id}` && request.method === "POST" && !(await hasInvite(env, request)))
    return json({ error: "invite" }, 403, h);
  return withHeaders(await env.DROPS.get(env.DROPS.idFromName(id)).fetch(request), h);
}

// ── router ───────────────────────────────────────────────────────────────────

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const h = cors(env, request);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: h });

    try {
      const path = url.pathname.replace(/\/+$/, "");
      if (path === "/tg/webhook" && request.method === "POST") return await webhook(env, request);
      if (path === "/api/health") return json({ ok: true }, 200, h);
      if (path === "/api/invites/redeem" && request.method === "POST")
        return await redeemInvite(env, request, h);
      if (path === "/api/invites" && request.method === "POST") return await createInvites(env, request, h);
      if (path === "/api/invites" && request.method === "GET") return await listInvites(env, request, h);
      const inviteCode = /^\/api\/invites\/(SHK-[A-Z0-9]{4}-[A-Z0-9]{4})$/i.exec(path)?.[1];
      if (inviteCode && request.method === "DELETE") return await deleteInvite(env, request, inviteCode, h);
      if (inviteCode && request.method === "PATCH") return await updateInvite(env, request, inviteCode, h);
      if (path === "/api/shares" && request.method === "POST") return await createShare(env, request, h);
      const drop = /^\/api\/drops\/([A-Za-z0-9_-]{22})(?:\/.*)?$/.exec(path);
      if (drop?.[1]) return await toDrop(env, request, drop[1], path, h);

      const share = /^\/api\/shares\/([A-Za-z0-9_-]{22})(?:\/(start|piece\/(\d{1,4})))?$/.exec(path);
      if (share?.[1]) {
        const id = share[1];
        const asked =
          !share[2] && request.method === "GET"
            ? inShare(env, id, "")
            : !share[2] && request.method === "DELETE"
              ? inShare(env, id, "remove", {
                  method: "POST",
                  headers: { "X-Owner-Secret": request.headers.get("X-Owner-Secret") ?? "" },
                })
              : share[2] === "start" && request.method === "POST"
                ? inShare(env, id, "start", { method: "POST" })
                : share[3] !== undefined && request.method === "GET"
                  ? inShare(env, id, `piece/${share[3]}`, {
                      headers: {
                        "X-Ticket": request.headers.get("X-Ticket") ?? url.searchParams.get("t") ?? "",
                      },
                    })
                  : null;
        const answer = await asked;
        if (answer) return withHeaders(answer, h);
        // Older shares, still in KV.
        if (!share[2] && request.method === "GET") {
          const record = await readShare(env, id);
          return record
            ? json(publicShare(record, await receivedPieces(env, record)), 200, h)
            : json({ error: "not_found" }, 404, h);
        }
        if (!share[2] && request.method === "DELETE") return await deleteShare(env, request, id, h);
        if (share[2] === "start" && request.method === "POST") return await startDownload(env, id, h);
        if (share[3] !== undefined && request.method === "GET")
          return await getPiece(env, request, id, Number(share[3]), h);
      }
      return json({ error: "not_found" }, 404, h);
    } catch {
      return json({ error: "server" }, 500, h);
    }
  },
};

export default worker;
export { DropObject } from "./drops";
export { ShareObject } from "./shares";
