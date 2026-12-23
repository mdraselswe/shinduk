import { androidShell } from "./android";

/** Windows of the page that are open now, not those just fading out. */
const OPEN = ["dialog", "alertdialog", "menu", "listbox"].map((role) => `[role=${role}][data-open]`).join();

/**
 * The phone's back button. "closed": something on top was closed (a photo, a
 * menu, a selection), and that was all. "leave": the app itself goes away.
 * Null: nothing was open, so the app goes back a page.
 */
export function closeOnTop(): "closed" | "leave" | null {
  // The lock screen: behind it nothing may move.
  if (document.querySelector("dialog[open]")) return "leave";
  const top = [...document.querySelectorAll<HTMLElement>(OPEN)].at(-1);
  if (!top && !document.documentElement.hasAttribute("data-has-selecting")) return null;
  // Everything that opens on top already closes with Escape.
  (top ?? document.body).dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }),
  );
  return "closed";
}

declare global {
  interface Window {
    /** Asked by the Android app (Page.kt, onBack). */
    shindukBack?: () => string | null;
  }
}

/** Answers the Android app's back button for as long as the app is open. */
export function answerBack(): () => void {
  if (!androidShell()) return () => undefined;
  window.shindukBack = closeOnTop;
  return () => {
    delete window.shindukBack;
  };
}
