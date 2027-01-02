/**
 * Small pictures of a shared folder, many in one request: the relay may take
 * only so many requests a day (docs/adr/0014), and each picture used to cost
 * two. What the screen asks for at the same moment goes together, filled up
 * with the pictures that come next in the grid.
 */

/** The relay gives no more than this at once (MAX_THUMBS in relay/src/drops.ts). */
export const THUMBS_AT_ONCE = 50;
/** Pictures kept (encrypted, as they came) for a tile that comes back. */
const KEEP = 300;
/** Tiles of one screen report one by one, within a frame or two. */
const GATHER_MS = 30;

/** Asks for these pictures and hands each over as it arrives. */
export type FetchThumbs = (
  ids: readonly string[],
  onThumb: (id: string, text: string) => void,
) => Promise<void>;

export interface ThumbLoader {
  /** One picture, or null when there is none. `ahead`: what the grid shows after it. */
  get: (id: string, ahead?: readonly string[]) => Promise<string | null>;
}

interface Waiting {
  promise: Promise<string | null>;
  settle: (text: string | null) => void;
}

export function thumbLoader(fetchThumbs: FetchThumbs): ThumbLoader {
  const kept = new Map<string, string>();
  const waiting = new Map<string, Waiting>();
  let queue: string[] = [];
  let next: readonly string[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const wait = (id: string): Waiting => {
    let settle: Waiting["settle"] = () => undefined;
    const promise = new Promise<string | null>((resolve) => {
      settle = resolve;
    });
    const entry = { promise, settle };
    waiting.set(id, entry);
    return entry;
  };

  const arrived = (id: string, text: string) => {
    kept.delete(id);
    kept.set(id, text);
    for (const old of kept.keys()) {
      if (kept.size <= KEEP) break;
      kept.delete(old);
    }
    waiting.get(id)?.settle(text);
    waiting.delete(id);
  };

  const send = async (ids: readonly string[]) => {
    // A connection that broke gets one more try, for what had not come yet.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const left = ids.filter((id) => waiting.has(id));
      if (!left.length) return;
      try {
        await fetchThumbs(left, arrived);
        break;
      } catch {
        // Tried again, or answered with "no picture" below.
      }
    }
    for (const id of ids) {
      waiting.get(id)?.settle(null);
      waiting.delete(id);
    }
  };

  const flush = () => {
    timer = null;
    const asked = queue;
    queue = [];
    for (const id of next) {
      // Only a request that goes anyway is filled up.
      if (asked.length % THUMBS_AT_ONCE === 0) break;
      if (kept.has(id) || waiting.has(id)) continue;
      wait(id);
      asked.push(id);
    }
    for (let i = 0; i < asked.length; i += THUMBS_AT_ONCE) void send(asked.slice(i, i + THUMBS_AT_ONCE));
  };

  return {
    get: (id, ahead = []) => {
      const have = kept.get(id);
      if (have !== undefined) return Promise.resolve(have);
      const already = waiting.get(id);
      if (already) return already.promise;
      const { promise } = wait(id);
      queue.push(id);
      next = ahead;
      timer ??= setTimeout(flush, GATHER_MS);
      return promise;
    },
  };
}

/** Reads `<id> <picture>` lines as they arrive. */
export async function readThumbLines(
  body: ReadableStream<Uint8Array>,
  onThumb: (id: string, text: string) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const lines = (rest + decoder.decode(value, { stream: true })).split("\n");
    // A line without its end is not whole yet.
    rest = lines.pop() ?? "";
    for (const line of lines) {
      const space = line.indexOf(" ");
      if (space > 0) onThumb(line.slice(0, space), line.slice(space + 1));
    }
  }
}
