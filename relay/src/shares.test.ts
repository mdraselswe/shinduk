// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env, type KV } from "./index";
import { ShareRoom, type ShareStorage } from "./shares";

const ID = "AbCdEfGhIjKlMnOpQrStUv";
const SECRET = "owner-secret-owner-secret";

function memoryStore(): ShareStorage & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: <T>(key: string) => Promise.resolve(structuredClone(data.get(key)) as T | undefined),
    put: (key, value) => {
      data.set(key, structuredClone(value));
      return Promise.resolve();
    },
    delete: (key) => Promise.resolve(data.delete(key)),
    list: () => Promise.reject(new Error("a share lists nothing")),
    setAlarm: () => Promise.resolve(),
    deleteAll: () => {
      data.clear();
      return Promise.resolve();
    },
  };
}

function setUp() {
  const kv = new Map<string, string>([["invite:SHK-AAAA-BBBB", JSON.stringify({ uses: 1, maxUses: 1 })]]);
  const KV: KV = {
    get: (key) => Promise.resolve(kv.get(key) ?? null),
    put: (key, value) => {
      kv.set(key, value);
      return Promise.resolve();
    },
    delete: (key) => {
      kv.delete(key);
      return Promise.resolve();
    },
    list: () => Promise.reject(new Error("no KV list for a share")),
  };
  const rooms = new Map<string, { room: ShareRoom; store: ReturnType<typeof memoryStore> }>();
  const base = { BOT_TOKEN: "123:abc", TELEGRAM_API: "https://tg.test" };
  const room = (id: string) => {
    const store = memoryStore();
    const made = rooms.get(id) ?? { store, room: new ShareRoom(store, base) };
    rooms.set(id, made);
    return made;
  };
  const env: Env = {
    ...base,
    KV,
    WEBHOOK_SECRET: "hook",
    ADMIN_TOKEN: "admin",
    ALLOWED_ORIGINS: "https://shinduk.example",
    SHARES: {
      idFromName: (name) => name,
      get: (id) => ({ fetch: (request) => room(String(id)).room.handle(request) }),
    },
  };
  const call = (path: string, init: RequestInit = {}) =>
    worker.fetch(
      new Request(`https://relay.test${path}`, {
        ...init,
        headers: { Origin: "https://shinduk.example", ...init.headers },
      }),
      env,
    );
  const create = (pieces: number, maxDownloads: number | null = null) =>
    call("/api/shares", {
      method: "POST",
      headers: { "X-Invite": "SHK-AAAA-BBBB" },
      body: JSON.stringify({
        id: ID,
        ownerTgId: 42,
        ownerSecret: SECRET,
        manifest: "enc",
        pieces,
        expiresInDays: 1,
        maxDownloads,
        hasPassword: false,
      }),
    });
  const hook = (n: number, from = 42) =>
    call("/tg/webhook", {
      method: "POST",
      headers: { "X-Telegram-Bot-Api-Secret-Token": "hook" },
      body: JSON.stringify({
        message: {
          message_id: n + 1,
          from: { id: from },
          chat: { id: from },
          caption: `shk-share:${ID}:${String(n)}`,
          document: { file_id: `file-${String(n)}` },
        },
      }),
    });
  const show = async () => (await (await call(`/api/shares/${ID}`)).json()) as Record<string, unknown>;
  return { call, create, hook, show, rooms };
}

describe("share links in a Durable Object", () => {
  beforeEach(() =>
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) =>
        Promise.resolve(
          String(input).endsWith("/getFile")
            ? Response.json({ ok: true, result: { file_path: "p" } })
            : new Response(new Uint8Array([1, 2, 3])),
        ),
      ),
    ),
  );
  afterEach(() => vi.unstubAllGlobals());

  it("is ready once the bot has every piece, with more than 1,000 of them and one sent twice", async () => {
    const { create, hook, show } = setUp();
    expect((await create(1200)).status).toBe(201);
    await hook(0, 99); // someone else's message
    for (let n = 0; n < 1199; n += 1) await hook(n);
    await hook(3);
    expect(await show()).toMatchObject({ received: 1199, ready: false });
    await hook(1199);
    expect(await show()).toMatchObject({ received: 1200, ready: true, downloadsLeft: null });
  });

  it("counts a download once: its ticket goes on working for a page that lost the connection", async () => {
    const { call, create, hook, show } = setUp();
    await create(2, 1);
    expect((await call(`/api/shares/${ID}/start`, { method: "POST" })).status).toBe(409);
    await hook(0);
    await hook(1);
    const start = await call(`/api/shares/${ID}/start`, { method: "POST" });
    expect(start.headers.get("Access-Control-Allow-Origin")).toBe("https://shinduk.example");
    const { ticket } = (await start.json()) as { ticket: string };
    expect((await call(`/api/shares/${ID}/start`, { method: "POST" })).status).toBe(410);
    expect((await call(`/api/shares/${ID}/piece/0`)).status).toBe(403);
    for (let i = 0; i < 3; i += 1) {
      const piece = await call(`/api/shares/${ID}/piece/1`, { headers: { "X-Ticket": ticket } });
      expect([...new Uint8Array(await piece.arrayBuffer())]).toEqual([1, 2, 3]);
    }
    expect(await show()).toMatchObject({ downloadsLeft: 0 });
  });

  it("goes when its owner ends it, or by itself", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { call, create, hook, rooms } = setUp();
      await create(1);
      await hook(0);
      const remove = (secret: string) =>
        call(`/api/shares/${ID}`, { method: "DELETE", headers: { "X-Owner-Secret": secret } });
      expect((await remove("nope")).status).toBe(403);
      expect((await remove(SECRET)).status).toBe(200);
      expect((await call(`/api/shares/${ID}`)).status).toBe(404);

      await create(1);
      const room = rooms.get(ID);
      await room?.room.end();
      expect((await call(`/api/shares/${ID}`)).status).toBe(200);
      vi.setSystemTime(Date.now() + 86_500_000);
      expect((await call(`/api/shares/${ID}`)).status).toBe(404);
      await room?.room.end();
      expect(room?.store.data.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
