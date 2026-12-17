import { afterEach, describe, expect, it, vi } from "vitest";
import { createInvites, InviteApiError, inviteStatus, listInvites, revokeInvite } from "./api";

vi.mock("@/config/env", () => ({
  publicEnv: { NEXT_PUBLIC_RELAY_URL: "https://relay.test/", NEXT_PUBLIC_OWNER_TELEGRAM_ID: 42 },
}));

const reply = (status: number, body: unknown = {}) =>
  vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

afterEach(() => vi.unstubAllGlobals());

describe("invite api", () => {
  it("sends the owner key and reads the invites", async () => {
    const fetchMock = reply(200, { invites: [{ code: "SHK-AAAA-BBBB", uses: 0, maxUses: 1 }] });
    vi.stubGlobal("fetch", fetchMock);
    const invites = await listInvites("secret");
    expect(invites[0]?.code).toBe("SHK-AAAA-BBBB");
    // An older relay sends no members: the list still works.
    expect(invites[0]?.members).toEqual([]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://relay.test/api/invites");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer secret");
  });

  it("drops an empty note and revokes by code", async () => {
    const fetchMock = reply(201, { codes: ["SHK-AAAA-BBBB"] });
    vi.stubGlobal("fetch", fetchMock);
    expect(await createInvites("k", { count: 1, maxUses: 1, note: "  " })).toEqual(["SHK-AAAA-BBBB"]);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ count: 1, maxUses: 1 });

    vi.stubGlobal("fetch", reply(200, { ok: true }));
    await expect(revokeInvite("k", "SHK-AAAA-BBBB")).resolves.toBeUndefined();
  });

  it("turns a wrong key into a forbidden error", async () => {
    vi.stubGlobal("fetch", reply(403, { error: "forbidden" }));
    await expect(listInvites("bad")).rejects.toEqual(new InviteApiError("forbidden"));
  });

  it("tells unused, partly used and full codes apart", () => {
    expect(inviteStatus({ uses: 0, maxUses: 1 })).toBe("unused");
    expect(inviteStatus({ uses: 2, maxUses: 5 })).toBe("partly");
    expect(inviteStatus({ uses: 1, maxUses: 1 })).toBe("full");
  });
});
