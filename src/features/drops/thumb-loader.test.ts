// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readThumbLines, thumbLoader, THUMBS_AT_ONCE, type FetchThumbs } from "./thumb-loader";

const names = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => `f${String(from + i)}`);

describe("small pictures of a shared folder, many at once", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const counted = (answer?: FetchThumbs) => {
    const calls: string[][] = [];
    const loader = thumbLoader((ids, onThumb) => {
      calls.push([...ids]);
      if (answer) return answer(ids, onThumb);
      for (const id of ids) onThumb(id, `pic-${id}`);
      return Promise.resolve();
    });
    return { calls, loader };
  };

  it("sends what is asked together as one request, filled up with what comes next", async () => {
    const { calls, loader } = counted();
    const all = names(0, 120);
    const first = all.slice(0, 12).map((id, i) => loader.get(id, all.slice(i + 1)));
    await vi.advanceTimersByTimeAsync(50);
    expect(await Promise.all(first)).toEqual(names(0, 12).map((id) => `pic-${id}`));
    expect(calls).toEqual([names(0, THUMBS_AT_ONCE)]);
    // The ones that came along need no request of their own.
    expect(await loader.get("f49", all.slice(50))).toBe("pic-f49");
    expect(calls).toHaveLength(1);
  });

  it("scrolls through 500 pictures in 10 requests", async () => {
    const { calls, loader } = counted();
    const all = names(0, 500);
    for (const [i, id] of all.entries()) {
      const got = loader.get(id, all.slice(i + 1, i + 1 + THUMBS_AT_ONCE));
      await vi.advanceTimersByTimeAsync(40);
      expect(await got).toBe(`pic-${id}`);
    }
    expect(calls).toHaveLength(10);
  });

  it("splits what is too much for one request", async () => {
    const { calls, loader } = counted();
    const got = names(0, 70).map((id) => loader.get(id));
    await vi.advanceTimersByTimeAsync(50);
    await Promise.all(got);
    expect(calls.map((c) => c.length)).toEqual([50, 20]);
  });

  it("gives each picture as it arrives, and asks again only for the rest when the line breaks", async () => {
    let broken = false;
    const { calls, loader } = counted((ids, onThumb) => {
      const [head, ...rest] = ids;
      if (!broken) {
        broken = true;
        if (head) onThumb(head, "one");
        return Promise.reject(new Error("offline"));
      }
      for (const id of [head, ...rest]) if (id && id !== "none") onThumb(id, "two");
      return Promise.resolve();
    });
    const got = ["a", "b", "none"].map((id) => loader.get(id));
    await vi.advanceTimersByTimeAsync(50);
    expect(await Promise.all(got)).toEqual(["one", "two", null]);
    expect(calls).toEqual([
      ["a", "b", "none"],
      ["b", "none"],
    ]);
  });

  it("answers null when the relay can't be reached, and tries again when asked again", async () => {
    let down = true;
    const { loader } = counted((ids, onThumb) => {
      if (down) return Promise.reject(new Error("offline"));
      for (const id of ids) onThumb(id, "back");
      return Promise.resolve();
    });
    const lost = loader.get("a");
    await vi.advanceTimersByTimeAsync(50);
    expect(await lost).toBeNull();
    down = false;
    const again = loader.get("a");
    await vi.advanceTimersByTimeAsync(50);
    expect(await again).toBe("back");
  });
});

describe("reading the answer", () => {
  it("puts lines together that arrive in parts, and drops one that was cut off", async () => {
    const bytes = new TextEncoder().encode("a AAAA\nb BB\nc CC");
    const got: [string, string][] = [];
    await readThumbLines(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3));
          controller.close();
        },
      }),
      (id, text) => got.push([id, text]),
    );
    expect(got).toEqual([
      ["a", "AAAA"],
      ["b", "BB"],
    ]);
  });
});
