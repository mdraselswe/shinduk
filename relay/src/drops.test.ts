// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DropRoom, MAX_GUEST_FILES, MAX_THUMBS, type DropStorage } from "./drops";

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
    list: <T>({ prefix, limit = Infinity }: { prefix: string; limit?: number }) => {
      listed.push(prefix);
      return Promise.resolve(
        new Map(
          [...data]
            .filter(([k]) => k.startsWith(prefix))
            .slice(0, limit)
            .map(([k, v]) => [k, structuredClone(v) as T]),
        ),
      );
    },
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
/** What was listed: each one costs a read per record. */
const listed: string[] = [];
/** Telegram refuses to delete. */
let refuses = false;
let deleteCalls = 0;
/** Telegram takes no piece. */
let full = false;

function telegram(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const ok = (result: unknown) => Promise.resolve(Response.json({ ok: true, result }));
  if (url.endsWith("/getChatMember")) return ok({ status: "administrator" });
  if (url.endsWith("/sendDocument")) {
    message += 1;
    // Read the body through, as Telegram would.
    return new Response(init?.body ?? null).arrayBuffer().then(() =>
      full
        ? Response.json({ ok: false })
        : Response.json({
            ok: true,
            result: { message_id: message, document: { file_id: `tg-${String(message)}` } },
          }),
    );
  }
  if (url.endsWith("/deleteMessages")) {
    deleteCalls += 1;
    if (refuses) return Promise.resolve(Response.json({ ok: false, parameters: { retry_after: 5 } }));
    const body = JSON.parse(String(init?.body)) as { message_ids: number[] };
    deleted.push(...body.message_ids);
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
    deleteCalls = 0;
    refuses = false;
    full = false;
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

  it("makes a link wait after five wrong passwords, longer each time", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { room } = await setUp("sesame");
      const open = (pass?: string) =>
        call(room, "/me", { headers: { ...asGuest(), ...(pass ? { "X-Guest-Pass": pass } : {}) } });
      // Opening the page without one is no guess.
      for (let i = 0; i < 10; i += 1) expect((await open()).status).toBe(401);
      for (let i = 0; i < 5; i += 1) expect((await open("nope")).status).toBe(401);
      const waiting = await open("sesame");
      expect(waiting.status).toBe(429);
      expect(await waiting.json()).toEqual({ error: "password_wait", retry: 30 });
      vi.setSystemTime(Date.now() + 31_000);
      expect((await open("nope")).status).toBe(401);
      vi.setSystemTime(Date.now() + 31_000);
      expect((await open("sesame")).status).toBe(429);
      vi.setSystemTime(Date.now() + 31_000);
      expect((await open("sesame")).status).toBe(200);
      // The right one starts the count again.
      expect((await open("nope")).status).toBe(401);
      expect((await open("sesame")).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes a password with letters a header can't carry", async () => {
    const { room } = await setUp("সিন্দুক");
    const headers = { ...asGuest(), "X-Guest-Pass": `utf8:${encodeURIComponent("সিন্দুক")}` };
    expect((await call(room, "/me", { headers })).status).toBe(200);
  });

  it("reserves the space of pieces sent side by side, and gives it back when Telegram fails", async () => {
    const { room } = await setUp();
    const both = await Promise.all([sendPiece(room, 600, asGuest()), sendPiece(room, 600, asGuest())]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 413]);
    full = true;
    expect((await sendPiece(room, 100, asGuest())).status).toBe(502);
    const me = (await (await call(room, "/me", { headers: asGuest() })).json()) as { used: number };
    expect(me.used).toBe(600);
  });

  it("frees a piece of an upload that was given up, but not one a file uses", async () => {
    const { room } = await setUp();
    const { piece } = (await (await sendPiece(room, 40, asGuest())).json()) as { piece: string };
    expect((await call(room, `/pieces/${piece}`, { method: "DELETE", headers: asOwner })).status).toBe(404);
    expect((await call(room, `/pieces/${piece}`, { method: "DELETE", headers: asGuest() })).status).toBe(200);
    expect(deleted).toHaveLength(1);
    const used = (await (await sendPiece(room, 10, asGuest())).json()) as { piece: string };
    await call(room, "/files", {
      method: "POST",
      headers: asGuest(),
      body: json({
        id: "FileFileFileFileFileFi",
        meta: "m",
        size: 10,
        pieces: [{ piece: used.piece, offset: 0, length: 10 }],
      }),
    });
    expect((await call(room, `/pieces/${used.piece}`, { method: "DELETE", headers: asGuest() })).status).toBe(
      409,
    );
  });

  it("limits how many files a guest adds, counting what an older link already has", async () => {
    const { room, store } = await setUp();
    const { piece } = (await (await sendPiece(room, 40, asGuest())).json()) as { piece: string };
    const add = (id: string) =>
      call(room, "/files", {
        method: "POST",
        headers: asGuest(),
        body: json({ id, meta: "m", size: 1, pieces: [{ piece, offset: 0, length: 1 }] }),
      });
    expect((await add("AaaaaaaaaaaaaaaaaaaaaA")).status).toBe(201);
    const guest = (await store.get<Record<string, unknown>>(`guest:${GUEST}`)) ?? {};
    expect(guest.files).toBe(1);
    delete guest.files;
    await store.put(`guest:${GUEST}`, guest);
    expect((await add("BbbbbbbbbbbbbbbbbbbbbB")).status).toBe(201);
    expect((await store.get<{ files: number }>(`guest:${GUEST}`))?.files).toBe(2);
    await store.put(`guest:${GUEST}`, { ...guest, files: MAX_GUEST_FILES });
    expect((await add("CcccccccccccccccccccCC")).status).toBe(413);
  });

  it("deletes a file of 120 pieces in two calls, and tries again when Telegram refuses", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { room, store } = await setUp();
      const pieces: { piece: string; offset: number; length: number }[] = [];
      for (let i = 0; i < 120; i += 1) {
        const { piece } = (await (await sendPiece(room, 5, asOwner)).json()) as { piece: string };
        pieces.push({ piece, offset: 0, length: 5 });
      }
      const id = "FileFileFileFileFileFi";
      await call(room, "/files", {
        method: "POST",
        headers: asOwner,
        body: json({ id, meta: "m", size: 600, pieces }),
      });
      refuses = true;
      await call(room, `/files/${id}?forever=1`, { method: "DELETE", headers: asOwner });
      expect(deleted).toEqual([]);
      const waiting = () => [...store.data.keys()].filter((k) => k.startsWith("gone:")).length;
      expect(waiting()).toBe(120);
      expect(store.alarm).toBeLessThanOrEqual(Date.now() + 600_000);

      refuses = false;
      deleteCalls = 0;
      vi.setSystemTime(Date.now() + 700_000);
      await room.purge();
      expect(deleteCalls).toBe(2);
      expect(new Set(deleted).size).toBe(120);
      expect(waiting()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a closed folder for its owner, who can open it again", async () => {
    const { room } = await setUp();
    await call(room, "", { method: "DELETE", headers: asOwner });
    expect((await call(room, "/me", { headers: asGuest() })).status).toBe(404);
    expect((await call(room, "/reopen", { method: "POST", headers: asGuest() })).status).toBe(404);
    expect((await call(room, "/files", { headers: asOwner })).status).toBe(200);
    expect(await (await call(room, "/me", { headers: asOwner })).json()).toMatchObject({
      closedAt: expect.any(Number) as number,
    });
    expect((await call(room, "/reopen", { method: "POST", headers: asOwner })).status).toBe(200);
    expect((await call(room, "/me", { headers: asGuest() })).status).toBe(200);
  });

  it("shuts revoked guests and closed folders out", async () => {
    const { room } = await setUp();
    await call(room, `/guests/${GUEST}`, { method: "PATCH", headers: asOwner, body: json({ revoke: true }) });
    expect((await call(room, "/me", { headers: asGuest() })).status).toBe(403);
    expect((await call(room, "", { method: "DELETE", headers: asOwner })).status).toBe(200);
    expect((await call(room, "/me", { headers: asOwner })).status).toBe(200);
    expect((await call(room, "/me", { headers: asGuest(OTHER) })).status).toBe(404);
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

  it("keeps a link's faces for the owner to write and the link to read, until it is stopped", async () => {
    const { room, store } = await twoFiles();
    await addView(room, { files: [FILE_A] });
    const faces = new Uint8Array(250_000).map((_, i) => i % 251);
    const put = (headers: Record<string, string>) =>
      call(room, `/views/${VIEW}/faces`, { method: "PUT", headers, body: faces });
    expect((await call(room, "/faces", { headers: asView() })).status).toBe(404);
    expect((await put(asView())).status).toBe(403);
    expect((await put(asGuest())).status).toBe(404);
    expect((await put(asOwner)).status).toBe(201);
    expect(await (await call(room, `/views/${VIEW}`, { headers: asOwner })).json()).toEqual({
      files: [FILE_A],
      faces: true,
    });
    expect(await (await call(room, "/me", { headers: asView() })).json()).toMatchObject({ faces: true });
    for (const headers of [asView(), asOwner]) {
      const res = await call(room, headers === asOwner ? `/views/${VIEW}/faces` : "/faces", { headers });
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(faces);
    }
    // A smaller index leaves no old parts behind.
    await call(room, `/views/${VIEW}/faces`, { method: "PUT", headers: asOwner, body: faces.slice(0, 10) });
    expect([...store.data.keys()].filter((k) => k.startsWith("faces:"))).toHaveLength(1);
    await call(room, `/views/${VIEW}`, { method: "PATCH", headers: asOwner, body: json({ revoke: true }) });
    expect([...store.data.keys()].filter((k) => k.startsWith("faces:"))).toHaveLength(0);
    expect((await put(asOwner)).status).toBe(404);
  });

  it("finds a piece's file without reading every file, in an older folder too", async () => {
    const { room, store, piece } = await twoFiles();
    await addView(room);
    // As it was before there was an index.
    for (const key of [...store.data.keys()])
      if (key.startsWith("at:") || key === "indexed") store.data.delete(key);
    listed.length = 0;
    const get = (range: string) => call(room, `/pieces/${piece}`, { headers: asView({ Range: range }) });
    expect((await get("bytes=0-4")).status).toBe(206);
    expect((await get("bytes=5-9")).status).toBe(206);
    expect((await get("bytes=5-8")).status).toBe(404);
    expect(listed).toEqual(["file:"]);
    // One in the Trash is no longer served.
    await call(room, `/files/${FILE_A}`, { method: "DELETE", headers: asOwner });
    expect((await get("bytes=0-4")).status).toBe(404);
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

  it("gives many small pictures at once, only those the asker may see", async () => {
    const { room, store } = await twoFiles();
    await addView(room, { files: [FILE_A] });
    for (const [id, text] of [
      [FILE_A, "pic-a"],
      [FILE_B, "pic-b"],
    ] as const) {
      await store.put(`file:${id}`, { ...(await store.get<object>(`file:${id}`)), hasThumb: true });
      await store.put(`thumb:${id}`, text);
    }
    const ask = (headers: Record<string, string>, ids: unknown) =>
      call(room, "/thumbs", { method: "POST", headers, body: json({ ids }) });
    const both = [FILE_B, FILE_A, FILE_B, "NoneNoneNoneNoneNoneNo"];
    expect(await (await ask(asOwner, both)).text()).toBe(`${FILE_B} pic-b\n${FILE_A} pic-a\n`);
    // A public link lists one file; nobody gets in with a wrong token.
    expect(await (await ask(asView(), both)).text()).toBe(`${FILE_A} pic-a\n`);
    expect((await ask(asGuest(GUEST, "x".repeat(32)), both)).status).toBe(403);
    // Another guest sees none of the first one's.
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
    const owners = (await store.get<{ guestId: string }>(`file:${FILE_A}`))?.guestId;
    expect(await (await ask(asGuest(), both)).text()).toBe(
      owners === GUEST ? `${FILE_B} pic-b\n${FILE_A} pic-a\n` : "",
    );
    expect(await (await ask(asGuest(OTHER), both)).text()).toBe("");
    // One in the Trash is the owner's alone.
    await call(room, `/files/${FILE_A}`, { method: "DELETE", headers: asOwner });
    expect(await (await ask(asView(), both)).text()).toBe("");
    expect(await (await ask(asOwner, [FILE_A])).text()).toBe(`${FILE_A} pic-a\n`);
    for (const bad of [[], "x", ["../info"], Array.from({ length: MAX_THUMBS + 1 }, () => FILE_A)])
      expect((await ask(asOwner, bad)).status).toBe(400);
  });
});
