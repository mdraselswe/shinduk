import { dateParts, effectiveDate, type DatedItem } from "@/features/library";

export const AGE_FILTERS = ["any", "week", "month", "year", "older"] as const;
export type AgeFilter = (typeof AGE_FILTERS)[number];
export const SIZE_FILTERS = ["any", "10mb", "100mb", "1gb"] as const;
export type SizeFilter = (typeof SIZE_FILTERS)[number];

const DAY = 24 * 60 * 60 * 1000;
const AGE_MS: Record<Exclude<AgeFilter, "any" | "older">, number> = {
  week: 7 * DAY,
  month: 30 * DAY,
  year: 365 * DAY,
};
const MIN_SIZE: Record<Exclude<SizeFilter, "any">, number> = {
  "10mb": 10 * 1024 ** 2,
  "100mb": 100 * 1024 ** 2,
  "1gb": 1024 ** 3,
};

/** True when a file is in the chosen date range and at least the chosen size. */
export function matchesFilters(
  file: DatedItem & { size: number },
  filters: { age: AgeFilter; size: SizeFilter },
  now: number,
): boolean {
  if (filters.size !== "any" && file.size < MIN_SIZE[filters.size]) return false;
  if (filters.age === "any") return true;
  const age = now - effectiveDate(file);
  return filters.age === "older" ? age > AGE_MS.year : age <= AGE_MS[filters.age];
}

export interface Memory<T> {
  /** How many years ago (1, 2…). */
  years: number;
  items: T[];
}

/**
 * "On this day": photos and videos taken on today's day and month in
 * earlier years, newest year first. Pure, for tests.
 */
export function onThisDay<T extends DatedItem>(
  items: readonly T[],
  now: number,
  timeZone: string,
): Memory<T>[] {
  const today = dateParts(now, timeZone);
  const byYear = new Map<number, T[]>();
  for (const item of items) {
    const when = effectiveDate(item);
    if (when > now) continue;
    // Cheap first: more than a day and a half from the date in UTC can't be it in any time zone.
    const year = new Date(when).getUTCFullYear();
    const near = [year - 1, year, year + 1].some(
      (y) => Math.abs(when - Date.UTC(y, today.month - 1, today.day, 12)) < 1.5 * DAY,
    );
    if (!near) continue;
    const d = dateParts(when, timeZone);
    if (d.month !== today.month || d.day !== today.day || d.year >= today.year) continue;
    const list = byYear.get(d.year) ?? [];
    list.push(item);
    byYear.set(d.year, list);
  }
  return [...byYear.entries()]
    .sort(([a], [b]) => b - a)
    .map(([year, list]) => ({ years: today.year - year, items: list }));
}
