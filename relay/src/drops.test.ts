// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DropRoom, type DropStorage } from "./drops";

function memoryStore(): DropStorage & { data: Map<string, unknown>; alarm: number | null } {
  const data = new Map<string, unknown>();
  const store = {
    data,
    alarm: null as number | null,
    get: <T>(key: string) => Promise.resolve(structuredClone(data.get(key)) as T | undefined),
    put: (key: string, value: unknown) => {
      data.set(key, structuredClone(value));
      return Promise.resolve();
    },
    delete: (key: string) => Promise.resolve(data.delete(key)),
    list: <T>({ prefix }: { prefix: string }) =>
      Promise.resolve(
        new Map(
          [...data].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v) as T]),
        ),
      ),
    setAlarm: (at: number) => {
      store.alarm = at;
      return Promise.resolve();
    },
    getAlarm: () => Promise.resolve(store.alarm),
  };
  return store;
}

const DROP = "DropDropDropDropDropDr";
const GUEST = "GuestGuestGuestGuestGu";
const OTHER = "OtherOtherOtherOtherOt";
const OWNER_SECRET = "owner-secret-owner-secret";
const TOKEN = "guest-token-guest-token-guest-tk";
const env = { BOT_TOKEN: "777:abc", TELEGRAM_API: "https://tg.test" };

let message = 100;
const deleted: number[] = [];

function telegram(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const ok = (result: unknown) => Promise.resolve(Response.json({ ok: true, result }));
  if (url.endsWith("/getChatMember")) return ok({ status: "administrator" });
  if (url.endsWith("/sendDocument")) {
    message += 1;
    // Read the body through, as Telegram would.
    return new Response(init?.body ?? null).arrayBuffer().then(() =>
      Response.json({
        ok: true,
        result: { message_id: message, document: { file_id: `tg-${String(message)}` } },
      }),
    );
  }
  if (url.endsWith("/deleteMessage")) {
    const body = JSON.parse(String(init?.body)) as { message_id: number };
    deleted.push(body.message_id);
    return ok(true);
  }
  if (url.endsWith("/getFile")) return ok({ file_path: "documents/x.shk" });
  if (url.includes("/file/bot")) return Promise.resolve(new Response(new Uint8Array([1, 2, 3, 4, 5])));
  return Promise.resolve(Response.json({ ok: false }));
}

const asOwner = { "X-Owner-Secret": OWNER_SECRET };
const asGuest = (id = GUEST, token = TOKEN) => ({ "X-Guest": `${id}.${token}` });

function call(room: DropRoom, path: string, init: RequestInit = {}) {
  const url = `https://relay.test/api/drops/${DROP}${path}`;
  const parts = new URL(url).pathname.split("/").filter(Boolean).slice(2);
  return room.handle(new Request(url, init), parts);
}

const json = (value: unknown) => JSON.stringify(value);

async function setUp(password?: string) {
  const store = memoryStore();
  const room = new DropRoom(store, env);
  const made = await call(room, "", {
    method: "POST",
    body: json({ id: DROP, chatId: -1001, ownerTgId: 42, ownerSecret: OWNER_SECRET, name: "enc-name" }),
  });
  expect(made.status).toBe(201);
  const guest = await call(room, "/guests", {
    method: "POST",
    headers: asOwner,
    body: json({
      id: GUEST,
      token: TOKEN,
      label: "enc-label",
      welcome: "enc-welcome",
      expiresAt: Date.now() + 86_400_000,
      quota: 1000,
      ...(password ? { password } : {}),
    }),
  });
  expect(guest.status).toBe(201);
  return { store, room };
}

async function sendPiece(room: DropRoom, size: number, headers: Record<string, string>) {
  return call(room, "/pieces", {
    method: "POST",
    headers: { ...headers, "Content-Length": String(size) },
    body: new Uint8Array(size),
  });
}

describe("guest upload folders", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(telegram));
    deleted.length = 0;
  });
  afterEach(() => vi.unstubAllGlobals());

  it("lets a guest send a piece, add a file and see only their own files", async () => {
    const { room } = await setUp();
    const sent = await sendPiece(room, 40, asGuest());
    expect(sent.status).toBe(201);
    const { piece } = (await sent.json()) as { piece: string };
    const file = await call(room, "/files", {
      method: "POST",
      headers: asGuest(),
      body: json({
        id: "FileFileFileFileFileFi",
        meta: "enc",
        size: 40,
        pieces: [{ piece, offset: 0, length: 40 }],
        thumb: "t",
      }),
    });
    expect(file.status).toBe(201);

    const mine = (await (await call(room, "/files", { headers: asGuest() })).json()) as {
      files: { id: string; hasThumb: boolean }[];
    };
    expect(mine.files).toEqual([expect.objectContaining({ id: "FileFileFileFileFileFi", hasThumb: true })]);
    expect(
      await (await call(room, "/files/FileFileFileFileFileFi/thumb", { headers: asGuest() })).text(),
    ).toBe("t");

    const me = (await (await call(room, "/me", { headers: asGuest() })).json()) as { used: number };
    expect(me.used).toBe(40);

    // A wrong token, or another guest, gets nothing.
    expect((await call(room, "/files", { headers: asGuest(GUEST, "x".repeat(32)) })).status).toBe(403);
    await call(room, "/guests", {
      method: "POST",
      headers: asOwner,
      body: json({
        id: OTHER,
        token: TOKEN,
        label: "l",
        welcome: "w",
        expiresAt: Date.now() + 1e6,
        quota: 10,
      }),
    });
    const theirs = (await (await call(room, "/files", { headers: asGuest(OTHER) })).json()) as {
      files: unknown[];
    };
    expect(theirs.files).toEqual([]);
    expect((await call(room, `/pieces/${piece}`, { headers: asGuest(OTHER) })).status).toBe(404);
    // The owner sees it.
    const all = (await (await call(room, "/files", { headers: asOwner })).json()) as { files: unknown[] };
    expect(all.files).toHaveLength(1);
  });

  it("refuses a piece over the guest's quota and a file using someone else's piece", async () => {
    const { room } = await setUp();
    expect((await sendPiece(room, 1001, asGuest())).status).toBe(413);
    const owners = (await (await sendPiece(room, 10, asOwner)).json()) as { piece: string };
    const res = await call(room, "/files", {
      method: "POST",
      headers: asGuest(),
      body: json({
        id: "FileFileFileFileFileFi",
        meta: "m",
        size: 10,
        pieces: [{ piece: owners.piece, offset: 0, length: 10 }],
      }),
    });
    expect(res.status).toBe(400);
  });

  it("asks for the password when the link has one", async () => {
    const { room } = await setUp("sesame");
    expect((await call(room, "/me", { headers: asGuest() })).status).toBe(401);
    expect((await call(room, "/me", { headers: { ...asGuest(), "X-Guest-Pass": "nope" } })).status).toBe(401);
    expect((await call(room, "/me", { headers: { ...asGuest(), "X-Guest-Pass": "sesame" } })).status).toBe(
      200,
    );
  });

  it("keeps a guest's deleted file in the owner's Trash, and removes its piece only when no file uses it", async () => {
    const { room } = await setUp();
    const { piece } = (await (await sendPiece(room, 30, asGuest())).json()) as { piece: string };
    for (const [id, offset] of [
      ["AaaaaaaaaaaaaaaaaaaaaA", 0],
      ["BbbbbbbbbbbbbbbbbbbbbB", 15],
    ] as const)
      await call(room, "/files", {
        method: "POST",
        headers: asGuest(),
        body: json({ id, meta: "m", size: 15, pieces: [{ piece, offset, length: 15 }] }),
      });

    expect(
      (await call(room, "/files/AaaaaaaaaaaaaaaaaaaaaA", { method: "DELETE", headers: asGuest() })).status,
    ).toBe(200);
    const guestView = (await (await call(room, "/files", { headers: asGuest() })).json()) as {
      files: unknown[];
    };
    expect(guestView.files).toHaveLength(1);
    const ownerView = (await (await call(room, "/files", { headers: asOwner })).json()) as {
      files: { id: string; trashedBy?: string }[];
    };
    expect(ownerView.files.find((f) => f.id === "AaaaaaaaaaaaaaaaaaaaaA")?.trashedBy).toBe("guest");

    // A guest can't delete for good; the owner can.
    await call(room, "/files/AaaaaaaaaaaaaaaaaaaaaA?forever=1", { method: "DELETE", headers: asOwner });
    expect(deleted).toEqual([]);
    await call(room, "/files/BbbbbbbbbbbbbbbbbbbbbB?forever=1", { method: "DELETE", headers: asOwner });
    expect(deleted).toHaveLength(1);
    const me = (await (await call(room, "/me", { headers: asGuest() })).json()) as { used: number };
    expect(me.used).toBe(0);
  });

  it("restores from the Trash, empties it after 30 days and drops pieces no file took", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { room, store } = await setUp();
      const { piece } = (await (await sendPiece(room, 10, asGuest())).json()) as { piece: string };
      await call(room, "/files", {
        method: "POST",
        headers: asGuest(),
        body: json({
          id: "FileFileFileFileFileFi",
          meta: "m",
          size: 10,
          pieces: [{ piece, offset: 0, length: 10 }],
        }),
      });
      await sendPiece(room, 5, asGuest()); // never used: the upload stopped
      await call(room, "/files/FileFileFileFileFileFi", { method: "DELETE", headers: asGuest() });
      await call(room, "/files/FileFileFileFileFileFi/restore", { method: "POST", headers: asOwner });
      expect(
        ((await store.get<{ trashedAt?: number }>("file:FileFileFileFileFileFi")) ?? {}).trashedAt,
      ).toBeUndefined();

      await call(room, "/files/FileFileFileFileFileFi", { method: "DELETE", headers: asGuest() });
      expect(store.alarm).not.toBeNull();
      vi.setSystemTime(Date.now() + 2 * 86_400_000);
      await room.purge();
      expect(deleted).toHaveLength(1); // the lonely piece
      vi.setSystemTime(Date.now() + 31 * 86_400_000);
      await room.purge();
      expect(deleted).toHaveLength(2);
      expect(await store.get("file:FileFileFileFileFileFi")).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shuts revoked guests and closed folders out", async () => {
    const { room } = await setUp();
    await call(room, `/guests/${GUEST}`, { method: "PATCH", headers: asOwner, body: json({ revoke: true }) });
    expect((await call(room, "/me", { headers: asGuest() })).status).toBe(403);
    expect((await call(room, "", { method: "DELETE", headers: asOwner })).status).toBe(200);
    expect((await call(room, "/me", { headers: asOwner })).status).toBe(404);
  });

  it("refuses a folder whose group the bot is not in", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json({ ok: true, result: { status: "left" } }))),
    );
    const room = new DropRoom(memoryStore(), env);
    const res = await call(room, "", {
      method: "POST",
      body: json({ id: DROP, chatId: -1001, ownerTgId: 42, ownerSecret: OWNER_SECRET, name: "n" }),
    });
    expect(res.status).toBe(400);
  });
});

describe("public view links", () => {
  const VIEW = "ViewViewViewViewViewVi";
  const VIEW_TOKEN = "view-token-view-token-view-token";
  const asView = (extra: Record<string, string> = {}) => ({ "X-View": `${VIEW}.${VIEW_TOKEN}`, ...extra });
  const FILE_A = "AaaaaaaaaaaaaaaaaaaaaA";
  const FILE_B = "BbbbbbbbbbbbbbbbbbbbbB";
  beforeEach(() => vi.stubGlobal("fetch", vi.fn(telegram)));
  afterEach(() => vi.unstubAllGlobals());

  /** Two files packed into one piece. */
  async function twoFiles() {
    const made = await setUp();
    const { piece } = (await (await sendPiece(made.room, 10, asGuest())).json()) as { piece: string };
    for (const [id, offset] of [
      [FILE_A, 0],
      [FILE_B, 5],
    ] as const)
      await call(made.room, "/files", {
        method: "POST",
        headers: asGuest(),
        body: json({ id, meta: "enc", size: 5, pieces: [{ piece, offset, length: 5 }] }),
      });
    return { ...made, piece };
  }

  const addView = (room: DropRoom, extra: Record<string, unknown> = {}) =>
    call(room, "/views", {
      method: "POST",
      headers: asOwner,
      body: json({
        id: VIEW,
        token: VIEW_TOKEN,
        bundle: "enc-bundle",
        expiresAt: Date.now() + 86_400_000,
        ...extra,
      }),
    });

  it("shows and serves only the chosen files, and never takes a change", async () => {
    const { room, piece } = await twoFiles();
    expect((await addView(room, { files: [FILE_A] })).status).toBe(201);
    const me = (await (await call(room, "/me", { headers: asView() })).json()) as { bundle: string };
    expect(me.bundle).toBe("enc-bundle");
    const list = (await (await call(room, "/files", { headers: asView() })).json()) as {
      files: { id: string }[];
    };
    expect(list.files.map((f) => f.id)).toEqual([FILE_A]);
    const mine = await call(room, `/pieces/${piece}`, { headers: asView({ Range: "bytes=0-4" }) });
    expect(mine.status).toBe(206);
    expect((await mine.arrayBuffer()).byteLength).toBe(5);
    // The other file's slice, the whole piece and no range at all are refused.
    for (const range of ["bytes=5-9", "bytes=0-9"])
      expect((await call(room, `/pieces/${piece}`, { headers: asView({ Range: range }) })).status).toBe(404);
    expect((await call(room, `/pieces/${piece}`, { headers: asView() })).status).toBe(404);
    expect((await call(room, `/files/${FILE_A}`, { method: "DELETE", headers: asView() })).status).toBe(403);
    expect((await sendPiece(room, 4, asView())).status).toBe(403);
  });

  it("shows everything without a list, asks for its password and stops when revoked", async () => {
    const { room } = await twoFiles();
    await addView(room, { password: "secret" });
    expect((await call(room, "/files", { headers: asView() })).status).toBe(401);
    const list = (await (
      await call(room, "/files", { headers: asView({ "X-Guest-Pass": "secret" }) })
    ).json()) as { files: unknown[] };
    expect(list.files).toHaveLength(2);
    await call(room, `/views/${VIEW}`, { method: "PATCH", headers: asOwner, body: json({ revoke: true }) });
    expect((await call(room, "/me", { headers: asView({ "X-Guest-Pass": "secret" }) })).status).toBe(403);
  });
});
