/**
 * Messages seen lately, so a file is not looked up again for every piece of it.
 * Telegram's reference to a file inside a message stops working after some
 * time (hours, sometimes less), so an old one is not used: an app left open
 * for days would otherwise stop opening files.
 */
export const REFERENCE_LIFE_MS = 30 * 60_000;

export class Remembered<T> {
  private readonly items = new Map<string, { value: T; at: number }>();

  constructor(
    private readonly max: number,
    private readonly lifeMs = REFERENCE_LIFE_MS,
  ) {}

  get(key: string, now = Date.now()): T | undefined {
    const item = this.items.get(key);
    if (!item) return undefined;
    if (now - item.at < this.lifeMs) return item.value;
    this.items.delete(key);
    return undefined;
  }

  set(key: string, value: T, now = Date.now()): void {
    this.items.delete(key);
    this.items.set(key, { value, at: now });
    if (this.items.size <= this.max) return;
    const oldest = this.items.keys().next();
    if (!oldest.done) this.items.delete(oldest.value);
  }

  delete(key: string): void {
    this.items.delete(key);
  }

  clear(): void {
    this.items.clear();
  }
}

/** Telegram no longer takes the reference to a file: its message has to be read again. Pure, for tests. */
export function isStaleReference(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /FILE_REFERENCE|FILEREF|File ref expired/i.test(text);
}

/** Runs `use`; when the file's reference was too old, `forget`s it and runs once more. Never a third time. */
export async function onceMoreWhenStale<T>(call: () => Promise<T>, forget: () => void): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (!isStaleReference(error)) throw error;
    forget();
    return call();
  }
}
