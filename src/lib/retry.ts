/**
 * Waits before a network call is tried again: 1 s, 2 s, 4 s … up to 30 s, or
 * as long as the server asked for. Without a connection it waits for that
 * instead (at most five minutes), so a lost Wi-Fi does not use up the tries.
 */
export async function waitToRetry(
  attempt: number,
  signal?: AbortSignal,
  askedSeconds?: number,
): Promise<void> {
  signal?.throwIfAborted();
  const offline = typeof navigator !== "undefined" && "onLine" in navigator && !navigator.onLine;
  const ms = offline
    ? 5 * 60_000
    : askedSeconds !== undefined
      ? (askedSeconds + 1) * 1000
      : Math.min(30_000, 1000 * 2 ** (attempt - 1));
  await new Promise<void>((resolve, reject) => {
    const end = () => {
      clearTimeout(timer);
      if (offline) globalThis.removeEventListener("online", done);
      signal?.removeEventListener("abort", stop);
    };
    const done = () => {
      end();
      resolve();
    };
    const stop = () => {
      end();
      reject(signal?.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(done, ms);
    if (offline) globalThis.addEventListener("online", done);
    signal?.addEventListener("abort", stop);
  });
}
