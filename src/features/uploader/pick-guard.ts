/**
 * A big pick on a phone can take minutes while the phone gets the files
 * ready, and the phone may close Shinduk meanwhile to free memory: the page
 * opens again and the files never arrive. A note left before the picker
 * opens tells the reopened page what happened, so it can say so instead of
 * showing nothing.
 */

const KEY = "shinduk.picking";
/** Older notes are from some other time, not a pick that just fell through. */
export const PICK_WINDOW_MS = 30 * 60_000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const local = (): Store | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

/** Call right before opening the file picker. */
export function markPicking(now = Date.now(), store: Store | null = local()): void {
  store?.setItem(KEY, String(now));
}

/** Call when the picker closes: files arrived, or it was cancelled. */
export function pickEnded(store: Store | null = local()): void {
  store?.removeItem(KEY);
}

/** On load: true when a pick was under way and the page was closed before it ended. Clears the note. */
export function takeLostPick(now = Date.now(), store: Store | null = local()): boolean {
  const raw = store?.getItem(KEY);
  if (!raw) return false;
  store?.removeItem(KEY);
  const at = Number(raw);
  return Number.isFinite(at) && now - at >= 0 && now - at < PICK_WINDOW_MS;
}
