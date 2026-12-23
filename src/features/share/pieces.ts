import { waitToRetry } from "@/lib/retry";

const TRIES = 8;

/** The relay said no, and will say it again. */
export class PieceRefused extends Error {}

async function onePiece(
  n: number,
  get: (n: number) => Promise<Response>,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  for (let attempt = 1; ; attempt += 1) {
    let asked: number | undefined;
    try {
      const res = await get(n);
      // The whole piece before any of it is passed on: a break in the middle starts only this one again.
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
      const body = (await res.json().catch(() => ({}))) as { error?: string; retry?: number };
      if (res.status < 500 && res.status !== 429) throw new PieceRefused(body.error ?? `piece-${String(n)}`);
      asked = body.retry;
      if (attempt >= TRIES) throw new Error(body.error ?? `piece-${String(n)}`);
    } catch (error) {
      if (error instanceof PieceRefused || signal?.aborted || attempt >= TRIES) throw error;
    }
    await waitToRetry(attempt, signal, asked);
  }
}

/** All pieces in order as one stream, each tried again when the connection breaks. */
export function pieceStream(
  count: number,
  get: (n: number) => Promise<Response>,
  signal?: AbortSignal,
): ReadableStream<Uint8Array> {
  let n = 0;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        if (n >= count) return controller.close();
        controller.enqueue(await onePiece(n, get, signal));
        n += 1;
      },
    },
    { highWaterMark: 0 },
  );
}
