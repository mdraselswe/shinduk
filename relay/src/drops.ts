/**
 * Guest upload folders ("drops", docs/adr/0014). A Shinduk user makes a folder
 * and gives each guest their own link. A guest's browser encrypts every file
 * and its name with that guest's key (in the link's #fragment), and sends the
 * encrypted pieces here; the Shinduk bot puts them in a private Telegram group
 * of the owner's, made for this folder. Guests see and delete only their own
 * files; the owner sees and deletes all. The Worker never sees a key, a name
 * or a plaintext byte.
 *
 * One Durable Object per folder keeps its records, so every change is seen at
 * once (KV is only eventually consistent).
 */

export interface DropStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
  list<T>(options: { prefix: string }): Promise<Map<string, T>>;
  setAlarm?(at: number): Promise<void>;
  getAlarm?(): Promise<number | null>;
}

export interface DropEnv {
  BOT_TOKEN: string;
  TELEGRAM_API?: string;
}

export interface DropInfo {
  id: string;
  chatId: number;
  ownerTgId: number;
  ownerSecretHash: string;
  /** Encrypted with the owner's key: the Worker never sees it. */
  name: string;
  createdAt: number;
  closedAt?: number;
}

export interface GuestRecord {
  id: string;
  tokenHash: string;
  /** The person's name as the owner wrote it, encrypted with the owner's key. */
  label: string;
  /** What the guest is shown: the folder's and owner's names, encrypted with the guest's key. */
  welcome: string;
  expiresAt: number;
  quota: number;
  used: number;
  passSalt?: string;
  passHash?: string;
  revokedAt?: number;
  createdAt: number;
}

export interface PieceRecord {
  id: string;
  guestId: string;
  fileId: string;
  messageId: number;
  size: number;
  refs: number;
  createdAt?: number;
}

export interface DropFile {
  id: string;
  guestId: string;
  /** Encrypted name, folder, type, size and date. */
  meta: string;
  /** Encrypted size, for quotas and progress. */
  size: number;
  pieces: { piece: string; offset: number; length: number }[];
  /** Its small picture is kept at `thumb:<id>`. */
  hasThumb?: boolean;
  createdAt: number;
  trashedAt?: number;
  trashedBy?: "guest" | "owner";
}

export interface DropFolder {
  id: string;
  guestId: string;
  /** Encrypted folder path. */
  path: string;
  createdAt: number;
}

/**
 * A public view-only link: whoever has it sees and downloads, never uploads or
 * deletes. The keys that open the files are in `bundle`, encrypted with a key
 * that only the link carries.
 */
export interface ViewRecord {
  id: string;
  tokenHash: string;
  bundle: string;
  /** Only these files; absent: every file, ones added later too. */
  files?: string[];
  expiresAt: number;
  passSalt?: string;
  passHash?: string;
  revokedAt?: number;
  createdAt: number;
}

export const OWNER = "owner";
export const TRASH_DAYS = 30;
export const MAX_PIECE = 19 * 1024 * 1024 + 64 * 1024;
/** Characters of an encrypted thumbnail; a stored value may be at most 128 KiB. */
export const MAX_THUMB = 100_000;
/** Files a view link may list by id: a stored value may be at most 128 KiB. */
export const MAX_VIEW_FILES = 3000;
const DAY = 86_400_000;
const ID = /^[A-Za-z0-9_-]{16,32}$/;

type Who = { kind: "owner" } | { kind: "guest"; guest: GuestRecord } | { kind: "view"; view: ViewRecord };

/** Who may also write: the owner and guests. */
type Writer = Exclude<Who, { kind: "view" }>;

const encoder = new TextEncoder();
async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
const randomId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
};
const reply = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

async function body<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

const api = (env: DropEnv) => env.TELEGRAM_API ?? "https://api.telegram.org";

async function bot<T>(
  env: DropEnv,
  method: string,
  payload: unknown,
): Promise<{ ok: boolean; result?: T; retry?: number }> {
  const res = await fetch(`${api(env)}/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data: { ok: boolean; result?: T; parameters?: { retry_after?: number } } = await res.json();
  return {
    ok: data.ok,
    ...(data.result === undefined ? {} : { result: data.result }),
    ...(data.parameters?.retry_after ? { retry: data.parameters.retry_after } : {}),
  };
}

/**
 * Sends one encrypted piece to the group as a document, streaming the request
 * body through: the Worker holds no more than a chunk of it at a time.
 */
async function sendPiece(
  env: DropEnv,
  chatId: number,
  piece: ReadableStream<Uint8Array>,
  size: number,
  name: string,
): Promise<{ fileId: string; messageId: number } | { retry: number } | null> {
  const boundary = `shk${randomId()}`;
  const head = encoder.encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n${String(chatId)}\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="disable_notification"\r\n\r\ntrue\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="document"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
  );
  const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
  const length = head.length + size + tail.length;
  const Fixed = (
    globalThis as { FixedLengthStream?: new (n: number) => TransformStream<Uint8Array, Uint8Array> }
  ).FixedLengthStream;
  // Without it (tests), a plain stream; Telegram needs the length, which Cloudflare's gives.
  const { readable, writable } = Fixed ? new Fixed(length) : new TransformStream<Uint8Array, Uint8Array>();
  const pump = (async () => {
    let writer = writable.getWriter();
    await writer.write(head);
    writer.releaseLock();
    // Stream to stream inside the runtime: the bytes never pass through this code. A wrong length fails the stream.
    await piece.pipeTo(writable, { preventClose: true });
    writer = writable.getWriter();
    await writer.write(tail);
    await writer.close();
  })();
  const res = await fetch(`${api(env)}/bot${env.BOT_TOKEN}/sendDocument`, {
    method: "POST",
    headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
    body: readable,
  });
  if (
    !(await pump.then(
      () => true,
      () => false,
    ))
  )
    return null;
  const data: {
    ok: boolean;
    result?: { message_id: number; document?: { file_id: string } };
    parameters?: { retry_after?: number };
  } = await res.json();
  if (data.parameters?.retry_after) return { retry: data.parameters.retry_after };
  const fileId = data.result?.document?.file_id;
  return data.ok && fileId && data.result ? { fileId, messageId: data.result.message_id } : null;
}

/** The records of one folder. Everything goes through `handle`. */
export class DropRoom {
  constructor(
    private readonly store: DropStorage,
    private readonly env: DropEnv,
  ) {}

  private info() {
    return this.store.get<DropInfo>("info");
  }

  /** Asks to be woken at `at`, unless an earlier wake-up is already set. */
  private async wake(at: number): Promise<void> {
    if (!this.store.setAlarm) return;
    const current = (await this.store.getAlarm?.()) ?? null;
    if (current === null || current > at) await this.store.setAlarm(at);
  }

  private async who(request: Request, info: DropInfo): Promise<Who | null> {
    const owner = request.headers.get("X-Owner-Secret");
    if (owner) return sameText(await sha256(owner), info.ownerSecretHash) ? { kind: "owner" } : null;
    const viewer = request.headers.get("X-View");
    if (viewer) {
      const [viewId = "", secret = ""] = viewer.split(".");
      if (!ID.test(viewId) || !secret) return null;
      const view = await this.store.get<ViewRecord>(`view:${viewId}`);
      if (!view || view.revokedAt || view.expiresAt < Date.now()) return null;
      return sameText(await sha256(secret), view.tokenHash) ? { kind: "view", view } : null;
    }
    const [guestId = "", token = ""] = (request.headers.get("X-Guest") ?? "").split(".");
    if (!ID.test(guestId) || !token) return null;
    const guest = await this.store.get<GuestRecord>(`guest:${guestId}`);
    if (!guest || guest.revokedAt || guest.expiresAt < Date.now()) return null;
    if (!sameText(await sha256(token), guest.tokenHash)) return null;
    return { kind: "guest", guest };
  }

  /** Has the guest or viewer given the link's password, if it has one? */
  private async passed(request: Request, guest: { passHash?: string; passSalt?: string }): Promise<boolean> {
    if (!guest.passHash || !guest.passSalt) return true;
    const given = request.headers.get("X-Guest-Pass") ?? "";
    return sameText(await sha256(`${guest.passSalt}:${given}`), guest.passHash);
  }

  async handle(request: Request, path: string[]): Promise<Response> {
    const [, action, itemId, sub] = path;
    if (!action && request.method === "POST") return this.create(request);
    const info = await this.info();
    if (!info || info.closedAt) return reply({ error: "not_found" }, 404);
    const who = await this.who(request, info);
    if (!who) return reply({ error: "forbidden" }, 403);
    if (who.kind === "guest" && !(await this.passed(request, who.guest)))
      return reply({ error: "password" }, 401);
    if (who.kind === "view") {
      if (!(await this.passed(request, who.view))) return reply({ error: "password" }, 401);
      return this.view(request, who.view, path);
    }

    if (!action && request.method === "DELETE" && who.kind === "owner") return this.close(info);
    if (action === "me" && request.method === "GET") return this.me(info, who);
    if (action === "views" && who.kind === "owner") {
      if (!itemId && request.method === "POST") return this.addView(request);
      if (itemId && request.method === "PATCH") return this.changeView(request, itemId);
    }
    if (action === "guests" && who.kind === "owner") {
      if (!itemId && request.method === "POST") return this.addGuest(request);
      if (!itemId && request.method === "GET") return this.guests();
      if (itemId && request.method === "PATCH") return this.changeGuest(request, itemId);
    }
    if (action === "pieces" && !itemId && request.method === "POST") return this.putPiece(request, info, who);
    if (action === "pieces" && itemId && request.method === "GET") return this.getPiece(request, itemId, who);
    if (action === "files") {
      if (!itemId && request.method === "POST") return this.addFile(request, who);
      if (!itemId && request.method === "GET") return this.files(who);
      if (itemId && !sub && request.method === "DELETE")
        return this.deleteFile(itemId, who, new URL(request.url).searchParams.has("forever"), info);
      if (itemId && sub === "restore" && request.method === "POST" && who.kind === "owner")
        return this.restoreFile(itemId);
      if (itemId && sub === "thumb" && request.method === "GET") return this.thumb(itemId, who);
    }
    if (action === "folders") {
      if (!itemId && request.method === "POST") return this.addFolder(request, who);
      if (itemId && request.method === "DELETE") return this.deleteFolder(itemId, who);
    }
    return reply({ error: "not_found" }, 404);
  }

  /** Everything a view link may do: read, and nothing else. */
  private async view(request: Request, view: ViewRecord, path: string[]): Promise<Response> {
    const [, action, itemId, sub] = path;
    if (request.method !== "GET") return reply({ error: "forbidden" }, 403);
    if (action === "me" && !itemId)
      return reply({ owner: false, view: true, bundle: view.bundle, expiresAt: view.expiresAt });
    const allowed = view.files ? new Set(view.files) : null;
    const shown = (file: DropFile) => !file.trashedAt && (!allowed || allowed.has(file.id));
    const all = async () =>
      [...(await this.store.list<DropFile>({ prefix: "file:" })).values()].filter(shown);
    if (action === "files" && !itemId) {
      const folders = allowed ? [] : [...(await this.store.list<DropFolder>({ prefix: "folder:" })).values()];
      return reply({
        files: (await all()).map((f) => ({ ...f, hasThumb: Boolean(f.hasThumb) })),
        folders,
      });
    }
    if (action === "files" && itemId && sub === "thumb") {
      const file = await this.store.get<DropFile>(`file:${itemId}`);
      const thumb =
        file && shown(file) && file.hasThumb ? await this.store.get<string>(`thumb:${itemId}`) : undefined;
      return thumb
        ? new Response(thumb, { headers: { "Content-Type": "text/plain" } })
        : reply({ error: "not_found" }, 404);
    }
    if (action === "pieces" && itemId) {
      // Small files share a piece: only the exact slice of a shown file goes out.
      const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get("Range") ?? "");
      const from = Number(range?.[1]);
      const length = Number(range?.[2]) - from + 1;
      const mine =
        range !== null &&
        (await all()).some((f) =>
          f.pieces.some((p) => p.piece === itemId && p.offset === from && p.length === length),
        );
      return mine
        ? this.getPiece(request, itemId, { kind: "view", view })
        : reply({ error: "not_found" }, 404);
    }
    return reply({ error: "not_found" }, 404);
  }

  private async addView(request: Request): Promise<Response> {
    const b = await body<{
      id?: unknown;
      token?: unknown;
      bundle?: unknown;
      files?: unknown;
      expiresAt?: unknown;
      password?: unknown;
    }>(request);
    if (
      !b ||
      typeof b.id !== "string" ||
      !ID.test(b.id) ||
      typeof b.token !== "string" ||
      b.token.length < 20 ||
      typeof b.bundle !== "string" ||
      b.bundle.length > 100_000 ||
      typeof b.expiresAt !== "number" ||
      (b.files !== undefined &&
        (!Array.isArray(b.files) ||
          b.files.length === 0 ||
          b.files.length > MAX_VIEW_FILES ||
          !b.files.every((f) => typeof f === "string" && ID.test(f))))
    )
      return reply({ error: "bad_request" }, 400);
    if (await this.store.get(`view:${b.id}`)) return reply({ error: "exists" }, 409);
    const salt = randomId();
    const view: ViewRecord = {
      id: b.id,
      tokenHash: await sha256(b.token),
      bundle: b.bundle,
      ...(Array.isArray(b.files) ? { files: b.files as string[] } : {}),
      expiresAt: b.expiresAt,
      createdAt: Date.now(),
      ...(typeof b.password === "string" && b.password
        ? { passSalt: salt, passHash: await sha256(`${salt}:${b.password}`) }
        : {}),
    };
    await this.store.put(`view:${view.id}`, view);
    return reply({ ok: true }, 201);
  }

  private async changeView(request: Request, id: string): Promise<Response> {
    const view = await this.store.get<ViewRecord>(`view:${id}`);
    if (!view) return reply({ error: "not_found" }, 404);
    const b = await body<{ revoke?: boolean; bundle?: unknown }>(request);
    if (!b) return reply({ error: "bad_request" }, 400);
    await this.store.put(`view:${id}`, {
      ...view,
      ...(b.revoke ? { revokedAt: Date.now() } : {}),
      // A person added after the link was made: their key goes into its bundle.
      ...(typeof b.bundle === "string" && b.bundle.length <= 100_000 ? { bundle: b.bundle } : {}),
    });
    return reply({ ok: true });
  }

  private async create(request: Request): Promise<Response> {
    const b = await body<{
      id?: unknown;
      chatId?: unknown;
      ownerTgId?: unknown;
      ownerSecret?: unknown;
      name?: unknown;
    }>(request);
    if (
      !b ||
      typeof b.id !== "string" ||
      !ID.test(b.id) ||
      typeof b.chatId !== "number" ||
      typeof b.ownerTgId !== "number" ||
      typeof b.ownerSecret !== "string" ||
      b.ownerSecret.length < 20 ||
      typeof b.name !== "string" ||
      b.name.length > 2000
    )
      return reply({ error: "bad_request" }, 400);
    if (await this.info()) return reply({ error: "exists" }, 409);
    // The bot must be able to post there: a wrong group would lose every file.
    const member = await bot<{ status: string }>(this.env, "getChatMember", {
      chat_id: b.chatId,
      user_id: Number(this.env.BOT_TOKEN.split(":")[0]),
    });
    if (!member.ok || !["administrator", "member"].includes(member.result?.status ?? ""))
      return reply({ error: "bot_not_in_group" }, 400);
    const info: DropInfo = {
      id: b.id,
      chatId: b.chatId,
      ownerTgId: b.ownerTgId,
      ownerSecretHash: await sha256(b.ownerSecret),
      name: b.name,
      createdAt: Date.now(),
    };
    await this.store.put("info", info);
    return reply({ ok: true }, 201);
  }

  private async close(info: DropInfo): Promise<Response> {
    await this.store.put("info", { ...info, closedAt: Date.now() });
    return reply({ ok: true });
  }

  private async me(info: DropInfo, who: Writer): Promise<Response> {
    if (who.kind === "owner") return reply({ owner: true, name: info.name, createdAt: info.createdAt });
    const g = who.guest;
    return reply({
      owner: false,
      welcome: g.welcome,
      expiresAt: g.expiresAt,
      quota: g.quota,
      used: g.used,
    });
  }

  private async addGuest(request: Request): Promise<Response> {
    const b = await body<Partial<GuestRecord> & { token?: string; password?: string }>(request);
    if (
      !b ||
      typeof b.id !== "string" ||
      !ID.test(b.id) ||
      typeof b.token !== "string" ||
      b.token.length < 20 ||
      typeof b.label !== "string" ||
      typeof b.welcome !== "string" ||
      typeof b.expiresAt !== "number" ||
      typeof b.quota !== "number" ||
      b.quota <= 0
    )
      return reply({ error: "bad_request" }, 400);
    if (await this.store.get(`guest:${b.id}`)) return reply({ error: "exists" }, 409);
    const salt = randomId();
    const guest: GuestRecord = {
      id: b.id,
      tokenHash: await sha256(b.token),
      label: b.label,
      welcome: b.welcome,
      expiresAt: b.expiresAt,
      quota: b.quota,
      used: 0,
      createdAt: Date.now(),
      ...(typeof b.password === "string" && b.password
        ? { passSalt: salt, passHash: await sha256(`${salt}:${b.password}`) }
        : {}),
    };
    await this.store.put(`guest:${guest.id}`, guest);
    return reply({ ok: true }, 201);
  }

  private async guests(): Promise<Response> {
    const all = await this.store.list<GuestRecord>({ prefix: "guest:" });
    return reply({
      guests: [...all.values()].map((g) => ({
        id: g.id,
        label: g.label,
        expiresAt: g.expiresAt,
        quota: g.quota,
        used: g.used,
        hasPassword: Boolean(g.passHash),
        createdAt: g.createdAt,
        ...(g.revokedAt ? { revokedAt: g.revokedAt } : {}),
      })),
    });
  }

  private async changeGuest(request: Request, id: string): Promise<Response> {
    const guest = await this.store.get<GuestRecord>(`guest:${id}`);
    if (!guest) return reply({ error: "not_found" }, 404);
    const b = await body<{ revoke?: boolean; expiresAt?: number; quota?: number }>(request);
    if (!b) return reply({ error: "bad_request" }, 400);
    const next: GuestRecord = {
      ...guest,
      ...(b.revoke ? { revokedAt: Date.now() } : {}),
      ...(typeof b.expiresAt === "number" ? { expiresAt: b.expiresAt } : {}),
      ...(typeof b.quota === "number" && b.quota > 0 ? { quota: b.quota } : {}),
    };
    await this.store.put(`guest:${id}`, next);
    return reply({ ok: true });
  }

  private guestIdOf(who: Exclude<Who, { kind: "view" }>) {
    return who.kind === "owner" ? OWNER : who.guest.id;
  }

  private async putPiece(request: Request, info: DropInfo, who: Writer): Promise<Response> {
    const size = Number(request.headers.get("Content-Length") ?? NaN);
    if (!Number.isInteger(size) || size <= 0 || size > MAX_PIECE || !request.body)
      return reply({ error: "bad_size" }, 400);
    if (who.kind === "guest" && who.guest.used + size > who.guest.quota)
      return reply({ error: "quota" }, 413);
    const id = randomId();
    const sent = await sendPiece(this.env, info.chatId, request.body, size, `${id}.shk`);
    if (!sent) return reply({ error: "telegram" }, 502);
    if ("retry" in sent) return reply({ error: "slow_down", retry: sent.retry }, 429);
    const now = Date.now();
    const piece: PieceRecord = {
      id,
      guestId: this.guestIdOf(who),
      fileId: sent.fileId,
      messageId: sent.messageId,
      size,
      refs: 0,
      createdAt: now,
    };
    await this.store.put(`piece:${id}`, piece);
    await this.wake(now + DAY + 60_000);
    if (who.kind === "guest") {
      const fresh = (await this.store.get<GuestRecord>(`guest:${who.guest.id}`)) ?? who.guest;
      await this.store.put(`guest:${fresh.id}`, { ...fresh, used: fresh.used + size });
    }
    return reply({ piece: id, size }, 201);
  }

  private async getPiece(request: Request, id: string, who: Who): Promise<Response> {
    const piece = await this.store.get<PieceRecord>(`piece:${id}`);
    if (!piece || (who.kind === "guest" && piece.guestId !== who.guest.id))
      return reply({ error: "not_found" }, 404);
    const file = await bot<{ file_path?: string }>(this.env, "getFile", { file_id: piece.fileId });
    if (!file.result?.file_path) return reply({ error: "telegram" }, 502);
    const range = request.headers.get("Range");
    const upstream = await fetch(`${api(this.env)}/file/bot${this.env.BOT_TOKEN}/${file.result.file_path}`, {
      ...(range ? { headers: { Range: range } } : {}),
    });
    if (!upstream.ok || !upstream.body) return reply({ error: "telegram" }, 502);
    const headers = new Headers({ "Content-Type": "application/octet-stream", "Cache-Control": "no-store" });
    // A viewer gets the asked slice even if Telegram sends the whole piece (it holds other files too).
    if (who.kind === "view" && upstream.status === 200) {
      const slice = /^bytes=(\d+)-(\d+)$/.exec(range ?? "");
      if (!slice) return reply({ error: "not_found" }, 404);
      const whole = await upstream.arrayBuffer();
      return new Response(whole.slice(Number(slice[1]), Number(slice[2]) + 1), { status: 206, headers });
    }
    for (const name of ["Content-Length", "Content-Range", "Accept-Ranges"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  }

  private async addFile(request: Request, who: Writer): Promise<Response> {
    const b = await body<Partial<DropFile> & { thumb?: unknown }>(request);
    if (
      !b ||
      typeof b.id !== "string" ||
      !ID.test(b.id) ||
      typeof b.meta !== "string" ||
      b.meta.length > 8000 ||
      typeof b.size !== "number" ||
      !Array.isArray(b.pieces) ||
      b.pieces.length === 0 ||
      b.pieces.length > 4000 ||
      (b.thumb !== undefined && (typeof b.thumb !== "string" || b.thumb.length > MAX_THUMB))
    )
      return reply({ error: "bad_request" }, 400);
    if (await this.store.get(`file:${b.id}`)) return reply({ error: "exists" }, 409);
    const guestId = this.guestIdOf(who);
    const pieces: DropFile["pieces"] = [];
    const records = new Map<string, PieceRecord>();
    for (const p of b.pieces) {
      if (
        typeof p !== "object" ||
        typeof p.piece !== "string" ||
        typeof p.offset !== "number" ||
        typeof p.length !== "number"
      )
        return reply({ error: "bad_request" }, 400);
      const record = records.get(p.piece) ?? (await this.store.get<PieceRecord>(`piece:${p.piece}`));
      if (!record || record.guestId !== guestId || p.offset < 0 || p.offset + p.length > record.size)
        return reply({ error: "bad_piece" }, 400);
      records.set(p.piece, record);
      pieces.push({ piece: p.piece, offset: p.offset, length: p.length });
    }
    for (const record of records.values())
      await this.store.put(`piece:${record.id}`, { ...record, refs: record.refs + 1 });
    const file: DropFile = {
      id: b.id,
      guestId,
      meta: b.meta,
      size: b.size,
      pieces,
      ...(typeof b.thumb === "string" && b.thumb ? { hasThumb: true } : {}),
      createdAt: Date.now(),
    };
    if (file.hasThumb) await this.store.put(`thumb:${file.id}`, b.thumb);
    await this.store.put(`file:${file.id}`, file);
    return reply({ ok: true }, 201);
  }

  private async files(who: Writer): Promise<Response> {
    const all = [...(await this.store.list<DropFile>({ prefix: "file:" })).values()];
    const folders = [...(await this.store.list<DropFolder>({ prefix: "folder:" })).values()];
    const mine = (guestId: string) => who.kind === "owner" || guestId === who.guest.id;
    return reply({
      files: all
        .filter((f) => mine(f.guestId) && (who.kind === "owner" || !f.trashedAt))
        .map((f) => ({ ...f, hasThumb: Boolean(f.hasThumb) })),
      folders: folders.filter((f) => mine(f.guestId)),
    });
  }

  private async thumb(id: string, who: Writer): Promise<Response> {
    const file = await this.store.get<DropFile>(`file:${id}`);
    const thumb = file?.hasThumb ? await this.store.get<string>(`thumb:${id}`) : undefined;
    if (!file || !thumb || (who.kind === "guest" && (file.guestId !== who.guest.id || file.trashedAt)))
      return reply({ error: "not_found" }, 404);
    return new Response(thumb, {
      headers: { "Content-Type": "text/plain", "Cache-Control": "private, max-age=86400" },
    });
  }

  private async deleteFile(id: string, who: Writer, forever: boolean, info: DropInfo): Promise<Response> {
    const file = await this.store.get<DropFile>(`file:${id}`);
    if (!file || (who.kind === "guest" && (file.guestId !== who.guest.id || file.trashedAt)))
      return reply({ error: "not_found" }, 404);
    if (forever && who.kind === "owner") {
      await this.removeForGood(file, info);
      return reply({ ok: true });
    }
    await this.store.put(`file:${id}`, { ...file, trashedAt: Date.now(), trashedBy: who.kind });
    await this.wake(Date.now() + TRASH_DAYS * DAY + 60_000);
    return reply({ ok: true });
  }

  private async restoreFile(id: string): Promise<Response> {
    const file = await this.store.get<DropFile>(`file:${id}`);
    if (!file) return reply({ error: "not_found" }, 404);
    const restored: DropFile = { ...file };
    delete restored.trashedAt;
    delete restored.trashedBy;
    await this.store.put(`file:${id}`, restored);
    return reply({ ok: true });
  }

  /** The file's record goes, and each piece no other file uses leaves Telegram too. */
  private async removeForGood(file: DropFile, info: DropInfo): Promise<void> {
    if (file.id) {
      await this.store.delete(`file:${file.id}`);
      await this.store.delete(`thumb:${file.id}`);
    }
    for (const pieceId of new Set(file.pieces.map((p) => p.piece))) {
      const piece = await this.store.get<PieceRecord>(`piece:${pieceId}`);
      if (!piece) continue;
      if (piece.refs > 1) {
        await this.store.put(`piece:${pieceId}`, { ...piece, refs: piece.refs - 1 });
        continue;
      }
      await bot(this.env, "deleteMessage", { chat_id: info.chatId, message_id: piece.messageId }).catch(
        () => undefined,
      );
      await this.store.delete(`piece:${pieceId}`);
      if (piece.guestId !== OWNER) {
        const guest = await this.store.get<GuestRecord>(`guest:${piece.guestId}`);
        if (guest)
          await this.store.put(`guest:${guest.id}`, { ...guest, used: Math.max(0, guest.used - piece.size) });
      }
    }
  }

  /**
   * Files in the Trash longer than TRASH_DAYS go for good, and so do pieces
   * that no file took within a day (an upload that stopped half-way).
   */
  async purge(): Promise<void> {
    const info = await this.info();
    if (!info) return;
    const now = Date.now();
    let next = Infinity;
    for (const file of (await this.store.list<DropFile>({ prefix: "file:" })).values()) {
      if (!file.trashedAt) continue;
      if (file.trashedAt + TRASH_DAYS * DAY <= now) await this.removeForGood(file, info);
      else next = Math.min(next, file.trashedAt + TRASH_DAYS * DAY);
    }
    for (const piece of (await this.store.list<PieceRecord>({ prefix: "piece:" })).values()) {
      if (piece.refs > 0) continue;
      const due = (piece.createdAt ?? 0) + DAY;
      if (due > now) {
        next = Math.min(next, due);
        continue;
      }
      const lonely: DropFile = {
        id: "",
        guestId: piece.guestId,
        meta: "",
        size: 0,
        pieces: [{ piece: piece.id, offset: 0, length: 0 }],
        createdAt: 0,
      };
      await this.removeForGood(lonely, info);
    }
    if (next !== Infinity) await this.store.setAlarm?.(next + 60_000);
  }

  private async addFolder(request: Request, who: Writer): Promise<Response> {
    const b = await body<{ id?: unknown; path?: unknown }>(request);
    if (
      !b ||
      typeof b.id !== "string" ||
      !ID.test(b.id) ||
      typeof b.path !== "string" ||
      b.path.length > 4000
    )
      return reply({ error: "bad_request" }, 400);
    const folder: DropFolder = {
      id: b.id,
      guestId: this.guestIdOf(who),
      path: b.path,
      createdAt: Date.now(),
    };
    await this.store.put(`folder:${folder.id}`, folder);
    return reply({ ok: true }, 201);
  }

  private async deleteFolder(id: string, who: Writer): Promise<Response> {
    const folder = await this.store.get<DropFolder>(`folder:${id}`);
    if (!folder || (who.kind === "guest" && folder.guestId !== who.guest.id))
      return reply({ error: "not_found" }, 404);
    await this.store.delete(`folder:${id}`);
    return reply({ ok: true });
  }
}

/** Cloudflare's Durable Object around a DropRoom (deployed with a SQLite-backed class, free plan). */
export class DropObject {
  private readonly room: DropRoom;
  constructor(
    private readonly state: {
      storage: {
        get<T>(key: string): Promise<T | undefined>;
        put(key: string, value: unknown): Promise<void>;
        delete(key: string): Promise<boolean>;
        list<T>(options: { prefix: string }): Promise<Map<string, T>>;
        setAlarm(at: number): Promise<void>;
        getAlarm(): Promise<number | null>;
      };
    },
    env: DropEnv,
  ) {
    const s = this.state.storage;
    this.room = new DropRoom(
      {
        get: (k) => s.get(k),
        put: (k, v) => s.put(k, v),
        delete: (k) => s.delete(k),
        list: (o) => s.list(o),
        setAlarm: (at) => s.setAlarm(at),
        getAlarm: () => s.getAlarm(),
      },
      env,
    );
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname.split("/").filter(Boolean).slice(2);
    try {
      return await this.room.handle(request, path);
    } catch {
      return reply({ error: "server" }, 500);
    }
  }

  async alarm(): Promise<void> {
    await this.room.purge();
  }
}
