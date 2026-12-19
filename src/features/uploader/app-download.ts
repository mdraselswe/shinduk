import { site } from "@/config";

export type DeviceOs = "windows" | "mac" | "linux" | "android";

/** Which of our apps a device can install. iPhones have none (docs/adr/0012). Pure, for tests. */
export function deviceOs(userAgent: string, maxTouchPoints = 0): DeviceOs | null {
  if (/Android/i.test(userAgent)) return "android";
  // An iPad says it is a Mac, but Macs have no touch screen.
  if (/iPhone|iPad|iPod|CrOS/i.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1))
    return null;
  if (/Windows/i.test(userAgent)) return "windows";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return "mac";
  return /Linux/i.test(userAgent) ? "linux" : null;
}

/** Where the newest installer is. */
export const downloadUrl = (os: DeviceOs) => `${site.apps.downloads}/${site.apps[os]}`;
