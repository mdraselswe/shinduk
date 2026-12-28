import { phonePlatform } from "./phone-platform";

/**
 * Opens a file picker and tells when an iPhone gave a pick back empty.
 *
 * Safari gets picked photos ready one by one, and when a single one fails
 * (often one that is only in iCloud) it drops the whole pick and sends the
 * page the same "cancel" as a tap on Cancel (WebKit, WKFileUploadPanel.mm).
 * The page cannot tell the two apart, except by time: picking many photos and
 * waiting for them takes far longer than changing one's mind.
 */

/** A picker open at least this long that brings nothing was probably not closed on purpose. */
export const EMPTY_PICK_MS = 20_000;

const waiting = new WeakMap<HTMLInputElement, AbortController>();

export function openFilePicker(
  input: HTMLInputElement | null,
  on: { empty: () => void; cancel?: () => void },
  ios = phonePlatform() === "ios",
): void {
  if (!input) return;
  waiting.get(input)?.abort();
  const done = new AbortController();
  waiting.set(input, done);
  const openedAt = Date.now();
  // React has no onCancel for inputs.
  input.addEventListener(
    "cancel",
    () => {
      done.abort();
      on.cancel?.();
      if (ios && Date.now() - openedAt >= EMPTY_PICK_MS) on.empty();
    },
    { signal: done.signal },
  );
  input.addEventListener("change", () => done.abort(), { signal: done.signal });
  input.click();
}
