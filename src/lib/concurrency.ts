/**
 * Lets the browser paint and handle taps between chunks of a long job, so a
 * big pick never freezes the screen. Uses scheduler.yield where it exists.
 */
export function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler?.yield) return scheduler.yield();
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Maps items with at most `limit` running at once, keeping the input order
 * in the result. `onDone` gets how many have finished so far. Every few
 * finished items it yields to the main thread.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
  onDone?: (done: number) => void,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index] as T, index);
      done += 1;
      onDone?.(done);
      if (done % 20 === 0) await yieldToMain();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}
