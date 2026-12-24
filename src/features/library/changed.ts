import type { ChangeGroup, FileEntry } from "./types";

/**
 * When each side of a file last changed (ADR 0010). Two devices can change
 * different things of the same file while apart (one moves it, the other stars
 * it): with a time for each, a merge keeps both.
 */

export const CHANGE_GROUPS = ["place", "trash", "star", "date"] as const satisfies readonly ChangeGroup[];

type Times = Record<ChangeGroup, number>;
type Marked = Pick<FileEntry, "changedAt" | "changed">;

/** The time of each group; 0 for one that never changed. Pure. */
export function changeTimes(file: Marked): Times {
  const all = file.changedAt ?? 0;
  const own = file.changed;
  // An older version of the app keeps one time for everything, and leaves the others as they were.
  // It never changes a date by itself, so its time says nothing about that.
  if (!own || Math.max(...CHANGE_GROUPS.map((g) => own[g] ?? 0)) < all)
    return { place: all, trash: all, star: all, date: own?.date ?? 0 };
  return { place: own.place ?? 0, trash: own.trash ?? 0, star: own.star ?? 0, date: own.date ?? 0 };
}

/** What to write beside a change of these groups made at `at`. Pure. */
export function changedNow(file: Marked, groups: readonly ChangeGroup[], at: number): Required<Marked> {
  const times = changeTimes(file);
  // Never older than what it replaces, even when this device's clock is behind.
  for (const g of groups) times[g] = Math.max(at, times[g] + 1);
  return asMarks(times);
}

export function asMarks(times: Times): Required<Marked> {
  return { changedAt: Math.max(...Object.values(times)), changed: { ...times } };
}
