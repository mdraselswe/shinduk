import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endedPieces } from "./clean-bot-chat";
import { pieceStream } from "./pieces";
import { forgetTicket, keepTicket, keptTicket } from "./ticket";

const DAY = 86_400_000;

describe("the bot chat", () => {
  it("loses pieces of ended links and of links too old to work, and nothing else", () => {
    const now = 100 * DAY;
    const id = (c: string) => c.repeat(22);
    const messages = [
      { messageId: 1, caption: `shk-share:${id("a")}:0`, date: now - DAY },
      { messageId: 2, caption: `shk-share:${id("b")}:0`, date: now - DAY },
      { messageId: 3, caption: `shk-share:${id("c")}:12`, date: now - 40 * DAY },
      { messageId: 4, caption: "my own file", date: now - 90 * DAY },
    ];
    // b was made on another device: still working, as far as this one knows.
    expect(endedPieces(messages, new Set([id("a")]), now)).toEqual([1, 3]);
  });
});

describe("a download's ticket", () => {
  afterEach(() => localStorage.clear());
  it("is kept for some hours, until it is forgotten", () => {
    keepTicket("s1", { ticket: "t", pieces: 3 }, 1000);
    expect(keptTicket("s1", 2000)).toEqual({ ticket: "t", pieces: 3 });
    expect(keptTicket("s1", 1000 + 6 * 3_600_000)).toBeNull();
    expect(keptTicket("s2", 2000)).toBeNull();
    forgetTicket("s1");
    expect(keptTicket("s1", 2000)).toBeNull();
  });
});

describe("downloading pieces", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("gets a piece again when the connection breaks in the middle of it", async () => {
    let calls = 0;
    const get = vi.fn((n: number) => {
      calls += 1;
      if (n === 1 && calls < 4) return Promise.reject(new TypeError("network"));
      return Promise.resolve(new Response(new Uint8Array([n, n])));
    });
    const all = new Response(pieceStream(3, get)).arrayBuffer();
    await vi.advanceTimersByTimeAsync(60_000);
    expect([...new Uint8Array(await all)]).toEqual([0, 0, 1, 1, 2, 2]);
    expect(get.mock.calls.map(([n]) => n)).toEqual([0, 1, 1, 1, 2]);
  });

  it("does not try again when the relay refuses", async () => {
    const get = vi.fn(() => Promise.resolve(Response.json({ error: "ticket" }, { status: 403 })));
    await expect(new Response(pieceStream(3, get)).arrayBuffer()).rejects.toThrow("ticket");
    expect(get).toHaveBeenCalledTimes(1);
  });
});
