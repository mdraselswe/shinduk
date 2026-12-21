/** Which phone guide to show. iPadOS reports itself as a Mac, but with touch. */
export type PhonePlatform = "ios" | "android" | "other";

export function phonePlatform(
  nav: { userAgent: string; maxTouchPoints?: number } | undefined = typeof navigator === "undefined"
    ? undefined
    : navigator,
): PhonePlatform {
  if (!nav) return "other";
  const ua = nav.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (/Macintosh/i.test(ua) && (nav.maxTouchPoints ?? 0) > 1) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "other";
}
