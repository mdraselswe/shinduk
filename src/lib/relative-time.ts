/** Picks the unit for "5 minutes ago" / "in 2 days" style text. */
export function relativeParts(ms: number, now: number): { value: number; unit: Intl.RelativeTimeFormatUnit } {
  const diff = (ms - now) / 1000;
  const abs = Math.abs(diff);
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, "second"],
    [3600, "minute"],
    [86_400, "hour"],
    [604_800, "day"],
    [2_629_800, "week"],
    [31_557_600, "month"],
  ];
  let unit: Intl.RelativeTimeFormatUnit = "year";
  let size = 31_557_600;
  let previous = 1;
  for (const [limit, u] of steps) {
    if (abs < limit) {
      unit = u;
      size = previous;
      break;
    }
    previous = limit;
  }
  return { value: Math.round(diff / size), unit };
}

/**
 * The same for something that already happened. The clock on screen ticks every
 * 30 seconds and Telegram's may run ahead of the phone's, so a fresh event can
 * seem to lie ahead: that is "now", never "in 10 seconds".
 */
export const pastParts = (ms: number, now: number) => relativeParts(Math.min(ms, now), now);
