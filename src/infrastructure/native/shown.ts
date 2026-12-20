import { androidShell } from "./android";

/**
 * Says when Shinduk leaves the screen and when it is back. The page in the
 * Android app always counts as visible, so there the app tells it.
 */
export function watchShown(listener: (shown: boolean) => void): () => void {
  const android = androidShell();
  if (android) {
    const stops = [android.on("away", () => listener(false)), android.on("back", () => listener(true))];
    return () => stops.forEach((stop) => stop());
  }
  const onChange = () => listener(document.visibilityState === "visible");
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}
