// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { type Env, type KV } from "./index";

function memoryKv(): KV & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: (key) => Promise.resolve(data.get(key) ?? null),
    put: (key, value) => {
      data.set(key, value);
      return Promise.resolve();
    },
    delete: (key) => {
      data.delete(key);
      return Promise.resolve();
    },
    list: ({ prefix }) =>
      Promise.resolve({
        keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
      }),
  };
}

const ORIGIN = "https://shinduk.example";
const ID = "AbCdEfGhIjKlMnOpQrStUv";

function env(): Env & { KV: ReturnType<typeof memoryKv> } {
  return {
    KV: memoryKv(),
    BOT_TOKEN: "123:abc",
    WEBHOOK_SECRET: "hook-secret",
    ADMIN_TOKEN: "admin-token",
    ALLOWED_ORIGINS: ORIGIN,
    TELEGRAM_API: "https://tg.test",
  };
}

const call = (e: Env, path: string, init: RequestInit = {}) =>
  worker.fetch(
    new Request(`https://relay.test${path}`, { ...init, headers: { Origin: ORIGIN, ...init.headers } }),
    e,
  );

async function invite(e: Env): Promise<string> {
  const res = await call(e, "/api/invites", {
    method: "POST",
    headers: { Authorization: "Bearer admin-token" },
    body: "{}",
  });
  const { codes } = (await res.json()) as { codes: string[] };
  const code = codes[0] ?? "";
  await call(e, "/api/invites/redeem", { method: "POST", body: JSON.stringify({ code }) });
  return code;
}

const shareBody = (pieces = 2) =>
  JSON.stringify({
    id: ID,
    ownerTgId: 42,
    ownerSecret: "owner-secret-owner-secret",
    manifest: "encrypted-manifest",
    pieces,
    expiresInDays: 7,
    maxDownloads: 1,
    hasPassword: false,
  });

const hook = (e: Env, caption: string, fromId = 42, secret = "hook-secret") =>
  call(e, "/tg/webhook", {
    method: "POST",
    headers: { "X-Telegram-Bot-Api-Secret-Token": secret },
    body: JSON.stringify({
      message: {
        message_id: 1,
        from: { id: fromId },
        chat: { id: fromId },
        caption,
        document: { file_id: `file-${caption}` },
      },
    }),
  });

afterEach(() => vi.unstubAllGlobals());

describe("relay", () => {
  it("answers health checks with CORS for allowed origins only", async () => {
    const e = env();
    const ok = await call(e, "/api/health");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
    const other = await worker.fetch(
      new Request("https://relay.test/api/health", { headers: { Origin: "https://evil.example" } }),
      e,
    );
    expect(other.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("creates invites for the admin only, and each code works once", async () => {
    const e = env();
    expect((await call(e, "/api/invites", { method: "POST", body: "{}" })).status).toBe(403);
    const res = await call(e, "/api/invites", {
      method: "POST",
      headers: { Authorization: "Bearer admin-token" },
      body: JSON.stringify({ count: 2 }),
    });
    const { codes } = (await res.json()) as { codes: string[] };
    expect(codes).toHaveLength(2);
    expect(codes[0]).toMatch(/^SHK-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const redeem = () =>
      call(e, "/api/invites/redeem", {
        method: "POST",
        body: JSON.stringify({ code: codes[0]?.toLowerCase() }),
      });
    expect((await redeem()).status).toBe(200);
    expect((await redeem()).status).toBe(410);
    // The same Telegram user may redeem again (a second device); someone else may not.
    const byUser = (code: string | undefined, tgId: number) =>
      call(e, "/api/invites/redeem", { method: "POST", body: JSON.stringify({ code, tgId }) });
    expect((await byUser(codes[1], 7)).status).toBe(200);
    expect((await byUser(codes[1], 7)).status).toBe(200);
    expect((await byUser(codes[1], 8)).status).toBe(410);
    expect(
      (
        await call(e, "/api/invites/redeem", {
          method: "POST",
          body: JSON.stringify({ code: "SHK-NOPE-NOPE" }),
        })
      ).status,
    ).toBe(404);
  });

  it("lists and revokes invites for the admin only", async () => {
    const e = env();
    const admin = { Authorization: "Bearer admin-token" };
    await call(e, "/api/invites", {
      method: "POST",
      headers: admin,
      body: JSON.stringify({ count: 2, maxUses: 3, note: "friends" }),
    });
    expect((await call(e, "/api/invites")).status).toBe(403);
    expect((await call(e, "/api/invites", { headers: { Authorization: "Bearer nope" } })).status).toBe(403);

    const listed = async () => {
      const res = await call(e, "/api/invites", { headers: admin });
      return (
        (await res.json()) as { invites: { code: string; uses: number; maxUses: number; note: string }[] }
      ).invites;
    };
    const invites = await listed();
    expect(invites).toHaveLength(2);
    const first = invites[0];
    expect(first).toMatchObject({ uses: 0, maxUses: 3, note: "friends" });
    expect(JSON.stringify(invites)).not.toContain("users");

    const code = first?.code ?? "";
    await call(e, "/api/invites/redeem", { method: "POST", body: JSON.stringify({ code, tgId: 5 }) });
    expect((await listed()).find((i) => i.code === code)?.uses).toBe(1);

    expect((await call(e, `/api/invites/${code}`, { method: "DELETE" })).status).toBe(403);
    expect((await call(e, `/api/invites/${code}`, { method: "DELETE", headers: admin })).status).toBe(200);
    expect((await call(e, `/api/invites/${code}`, { method: "DELETE", headers: admin })).status).toBe(404);
    expect(await listed()).toHaveLength(1);
    const redeemAgain = await call(e, "/api/invites/redeem", {
      method: "POST",
      body: JSON.stringify({ code, tgId: 5 }),
    });
    expect(redeemAgain.status).toBe(404);
  });

  it("shows the owner who joined with each code, and keeps names current", async () => {
    const e = env();
    const admin = { Authorization: "Bearer admin-token" };
    const res = await call(e, "/api/invites", {
      method: "POST",
      headers: admin,
      body: JSON.stringify({ maxUses: 5 }),
    });
    const code = ((await res.json()) as { codes: string[] }).codes[0] ?? "";
    const redeem = (body: Record<string, unknown>) =>
      call(e, "/api/invites/redeem", { method: "POST", body: JSON.stringify({ code, ...body }) });
    type Member = { id: number; name: string | null; username: string | null; joinedAt: number | null };
    const members = async () => {
      const list = await call(e, "/api/invites", { headers: admin });
      return ((await list.json()) as { invites: { members: Member[] }[] }).invites[0]?.members ?? [];
    };

    // Joined before names were recorded: only the id is known.
    const key = `invite:${code}`;
    const record = JSON.parse(e.KV.data.get(key) ?? "{}") as { uses: number; users: number[] };
    e.KV.data.set(key, JSON.stringify({ ...record, uses: 1, users: [7] }));
    expect(await members()).toEqual([{ id: 7, name: null, username: null, joinedAt: null }]);

    expect((await redeem({ tgId: 8, name: "  Rahim   Uddin ", username: "@rahim_u" })).status).toBe(200);
    expect((await redeem({ tgId: 9, name: "x".repeat(100), username: "bad name!" })).status).toBe(200);
    let list = await members();
    expect(list.map((m) => [m.id, m.name, m.username])).toEqual([
      [7, null, null],
      [8, "Rahim Uddin", "rahim_u"],
      [9, "x".repeat(64), null],
    ]);

    // Opening the app again fills in or updates the name, without using another seat.
    expect((await redeem({ tgId: 7, name: "Karim", username: "karim" })).status).toBe(200);
    list = await members();
    expect(list.find((m) => m.id === 7)).toMatchObject({ name: "Karim", username: "karim" });
    expect(JSON.parse(e.KV.data.get(key) ?? "{}")).toMatchObject({ uses: 3 });
  });

  it("lets the admin change or clear a code's note", async () => {
    const e = env();
    const admin = { Authorization: "Bearer admin-token" };
    const res = await call(e, "/api/invites", {
      method: "POST",
      headers: admin,
      body: JSON.stringify({ note: "owner" }),
    });
    const code = ((await res.json()) as { codes: string[] }).codes[0] ?? "";
    const patch = (note: unknown, headers: Record<string, string> = admin) =>
      call(e, `/api/invites/${code}`, { method: "PATCH", headers, body: JSON.stringify({ note }) });
    const noteNow = () => (JSON.parse(e.KV.data.get(`invite:${code}`) ?? "{}") as { note?: string }).note;

    expect((await patch("x", {})).status).toBe(403);
    expect((await patch(42)).status).toBe(400);
    expect((await patch("  Gedu Shop (test)  ")).status).toBe(200);
    expect(noteNow()).toBe("Gedu Shop (test)");
    expect((await patch("")).status).toBe(200);
    expect(noteNow()).toBeUndefined();
    expect(
      (await call(e, "/api/invites/SHK-ZZZZ-ZZZZ", { method: "PATCH", headers: admin, body: "{}" })).status,
    ).toBe(400);
    expect(
      (
        await call(e, "/api/invites/SHK-ZZZZ-ZZZZ", {
          method: "PATCH",
          headers: admin,
          body: JSON.stringify({ note: "a" }),
        })
      ).status,
    ).toBe(404);
  });

  it("needs an invite to create a share", async () => {
    const e = env();
    expect((await call(e, "/api/shares", { method: "POST", body: shareBody() })).status).toBe(403);
    const code = await invite(e);
    const res = await call(e, "/api/shares", {
      method: "POST",
      headers: { "X-Invite": code },
      body: shareBody(),
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ id: ID, pieces: 2, ready: false, received: 0 });
  });

  it("records pieces from the owner's webhook messages, then serves them with a ticket", async () => {
    const e = env();
    const code = await invite(e);
    await call(e, "/api/shares", { method: "POST", headers: { "X-Invite": code }, body: shareBody() });

    expect((await hook(e, `shk-share:${ID}:0`, 42, "wrong")).status).toBe(403);
    await hook(e, `shk-share:${ID}:0`, 99); // not the owner: ignored
    expect(await (await call(e, `/api/shares/${ID}`)).json()).toMatchObject({ received: 0 });
    expect((await call(e, `/api/shares/${ID}/start`, { method: "POST" })).status).toBe(409);

    await hook(e, `shk-share:${ID}:0`);
    await hook(e, `shk-share:${ID}:1`);
    await hook(e, `shk-share:${ID}:7`); // out of range: ignored
    expect(await (await call(e, `/api/shares/${ID}`)).json()).toMatchObject({
      received: 2,
      ready: true,
      downloadsLeft: 1,
    });

    const start = await call(e, `/api/shares/${ID}/start`, { method: "POST" });
    const { ticket } = (await start.json()) as { ticket: string };
    expect((await call(e, `/api/shares/${ID}/start`, { method: "POST" })).status).toBe(410);

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/getFile"))
        return Promise.resolve(Response.json({ ok: true, result: { file_path: "documents/p0" } }));
      if (url.endsWith("/documents/p0")) return Promise.resolve(new Response(new Uint8Array([1, 2, 3])));
      return Promise.resolve(new Response("no", { status: 404 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    expect((await call(e, `/api/shares/${ID}/piece/0`)).status).toBe(403);
    const piece = await call(e, `/api/shares/${ID}/piece/0`, { headers: { "X-Ticket": ticket } });
    expect(piece.status).toBe(200);
    expect([...new Uint8Array(await piece.arrayBuffer())]).toEqual([1, 2, 3]);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://tg.test/bot123:abc/getFile");
  });

  it("lets only the owner delete a share", async () => {
    const e = env();
    const code = await invite(e);
    await call(e, "/api/shares", { method: "POST", headers: { "X-Invite": code }, body: shareBody(1) });
    await hook(e, `shk-share:${ID}:0`);
    expect(
      (await call(e, `/api/shares/${ID}`, { method: "DELETE", headers: { "X-Owner-Secret": "nope" } }))
        .status,
    ).toBe(403);
    expect(
      (
        await call(e, `/api/shares/${ID}`, {
          method: "DELETE",
          headers: { "X-Owner-Secret": "owner-secret-owner-secret" },
        })
      ).status,
    ).toBe(200);
    expect((await call(e, `/api/shares/${ID}`)).status).toBe(404);
    expect([...e.KV.data.keys()].some((k) => k.startsWith("piece:"))).toBe(false);
  });
});
