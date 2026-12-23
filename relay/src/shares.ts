/**
 * One share link's records, in a Durable Object of its own (docs/adr/0008).
 * KV allows only 1,000 `list` calls and writes a day on the free plan and may
 * answer a minute late; here every piece is counted at once and nothing is listed.
 * Everything goes by itself when the link ends.
 */

import type { DropStorage } from "./drops";

export interface ShareStorage extends DropStorage {
  deleteAll(): Promise<void>;
}

export interface ShareEnv {
  BOT_TOKEN: string;
  TELEGRAM_API?: string;
}

export interface CreateShareBody {
  id: string;
  ownerTgId: number;
  ownerSecret: string;
  manifest: string;
  pieces: number;
  expiresInDays: number;
  maxDownloads: number | null;
  hasPassword: boolean;
}

interface ShareInfo {
  id: string;
  ownerTgId: number;
  ownerSecretHash: string;
  manifest: string;
  pieces: number;
  /** Pieces the bot has; all of them: the link is ready. */
  received: number;
  expiresAt: number;
  maxDownloads: number | null;
  downloads: number;
  hasPassword: boolean;
}

const TICKET_MS = 6 * 3_600_000;

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const reply = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

/** No such share here: the Worker then looks among the older ones in KV. */
export const UNKNOWN = "X-Unknown-Share";
const unknown = () => {
  const res = reply({ error: "not_found" }, 404);
  res.headers.set(UNKNOWN, "1");
  return res;
};

const publicShare = (s: ShareInfo) => ({
  id: s.id,
  manifest: s.manifest,
  pieces: s.pieces,
  ready: s.received >= s.pieces,
  received: s.received,
  expiresAt: s.expiresAt,
  hasPassword: s.hasPassword,
  downloadsLeft: s.maxDownloads === null ? null : Math.max(0, s.maxDownloads - s.downloads),
});

export class ShareRoom {
  constructor(
    private readonly store: ShareStorage,
    private readonly env: ShareEnv,
  ) {}

  private async info(): Promise<ShareInfo | null> {
    const info = await this.store.get<ShareInfo>("info");
    return info && info.expiresAt > Date.now() ? info : null;
  }

  /** Makes the share; the Worker has checked the invite and the body. */
  async create(body: CreateShareBody): Promise<Response> {
    const ownerSecretHash = await sha256Hex(body.ownerSecret);
    if (await this.store.get("info")) return reply({ error: "exists" }, 409);
    const info: ShareInfo = {
      id: body.id,
      ownerTgId: body.ownerTgId,
      ownerSecretHash,
      manifest: body.manifest,
      pieces: body.pieces,
      received: 0,
      expiresAt: Date.now() + body.expiresInDays * 86_400_000,
      maxDownloads: body.maxDownloads,
      downloads: 0,
      hasPassword: body.hasPassword,
    };
    await this.store.put("info", info);
    await this.store.setAlarm?.(info.expiresAt + 60_000);
    return reply(publicShare(info), 201);
  }

  /** The bot got piece `n` from the Telegram user `from`. */
  async received(from: number, n: number, fileId: string): Promise<Response> {
    const known = await this.store.get<string>(`piece:${String(n)}`);
    const info = await this.info();
    if (!info) return unknown();
    if (info.ownerTgId !== from || !Number.isInteger(n) || n < 0 || n >= info.pieces)
      return reply({ ok: false });
    await this.store.put(`piece:${String(n)}`, fileId);
    // The same piece sent again counts once.
    if (known === undefined) await this.store.put("info", { ...info, received: info.received + 1 });
    return reply({ ok: true });
  }

  async show(): Promise<Response> {
    const info = await this.info();
    return info ? reply(publicShare(info)) : unknown();
  }

  /** Counts one download and gives a ticket for its pieces, good for some hours. */
  async start(): Promise<Response> {
    const info = await this.info();
    if (!info) return unknown();
    if (info.received < info.pieces) return reply({ error: "not_ready" }, 409);
    if (info.maxDownloads !== null && info.downloads >= info.maxDownloads)
      return reply({ error: "limit_reached" }, 410);
    const ticket = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))))
      .replaceAll("+", "-")
      .replaceAll("/", "_");
    await this.store.put("info", { ...info, downloads: info.downloads + 1 });
    await this.store.put(`ticket:${ticket}`, Date.now() + TICKET_MS);
    return reply({ ticket, pieces: info.pieces });
  }

  async piece(n: number, ticket: string): Promise<Response> {
    const info = await this.info();
    if (!info) return unknown();
    const until = ticket ? await this.store.get<number>(`ticket:${ticket}`) : undefined;
    if (until === undefined || until < Date.now()) return reply({ error: "ticket" }, 403);
    const fileId = await this.store.get<string>(`piece:${String(n)}`);
    if (!fileId) return reply({ error: "no_piece" }, 404);
    const api = this.env.TELEGRAM_API ?? "https://api.telegram.org";
    const found = await fetch(`${api}/bot${this.env.BOT_TOKEN}/getFile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ file_id: fileId }),
    });
    const file: { result?: { file_path?: string }; parameters?: { retry_after?: number } } =
      await found.json();
    if (!file.result?.file_path)
      return file.parameters?.retry_after
        ? reply({ error: "slow_down", retry: file.parameters.retry_after }, 429)
        : reply({ error: "telegram" }, 502);
    const upstream = await fetch(`${api}/file/bot${this.env.BOT_TOKEN}/${file.result.file_path}`);
    if (!upstream.ok || !upstream.body) return reply({ error: "telegram" }, 502);
    const headers = new Headers({ "Content-Type": "application/octet-stream", "Cache-Control": "no-store" });
    const length = upstream.headers.get("Content-Length");
    if (length) headers.set("Content-Length", length);
    return new Response(upstream.body, { status: 200, headers });
  }

  async remove(secret: string): Promise<Response> {
    const hash = await sha256Hex(secret);
    const info = await this.info();
    if (!info) return unknown();
    if (!sameText(hash, info.ownerSecretHash)) return reply({ error: "forbidden" }, 403);
    await this.store.deleteAll();
    return reply({ ok: true });
  }

  /** The link has ended: nothing of it stays. */
  async end(): Promise<void> {
    if (!(await this.info())) await this.store.deleteAll();
  }

  /** The Worker's calls: only it can reach this object. */
  async handle(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname.replace(/\/+$/, "");
    if (path === "/create") return this.create(await request.json());
    if (path === "/received") {
      const b: { from: number; n: number; fileId: string } = await request.json();
      return this.received(b.from, b.n, b.fileId);
    }
    if (path === "/start") return this.start();
    if (path === "/remove") return this.remove(request.headers.get("X-Owner-Secret") ?? "");
    const piece = /^\/piece\/(\d{1,4})$/.exec(path)?.[1];
    if (piece !== undefined) return this.piece(Number(piece), request.headers.get("X-Ticket") ?? "");
    return this.show();
  }
}

/** Cloudflare's Durable Object around a ShareRoom (SQLite-backed class, free plan). */
export class ShareObject {
  private readonly room: ShareRoom;
  constructor(
    state: {
      storage: Required<Pick<ShareStorage, "setAlarm" | "getAlarm">> & ShareStorage;
    },
    env: ShareEnv,
  ) {
    const s = state.storage;
    this.room = new ShareRoom(
      {
        get: (k) => s.get(k),
        put: (k, v) => s.put(k, v),
        delete: (k) => s.delete(k),
        list: (o) => s.list(o),
        setAlarm: (at) => s.setAlarm(at),
        getAlarm: () => s.getAlarm(),
        deleteAll: () => s.deleteAll(),
      },
      env,
    );
  }

  async fetch(request: Request): Promise<Response> {
    try {
      return await this.room.handle(request);
    } catch {
      return reply({ error: "server" }, 500);
    }
  }

  async alarm(): Promise<void> {
    await this.room.end();
  }
}
