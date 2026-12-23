import type { FileEntry } from "@/features/library";

export const SORT_KEYS = ["name", "date", "size"] as const;
export type SortKey = (typeof SORT_KEYS)[number];
/** "recent": what was added last or, in the trash, thrown away last. */
export const LIST_SORT_KEYS = ["recent", ...SORT_KEYS] as const;
export type ListSortKey = (typeof LIST_SORT_KEYS)[number];
export interface Sort {
  key: ListSortKey;
  /** Names start at A; dates and sizes start with the newest and the biggest. */
  reverse: boolean;
}

// One collator for the whole list: localeCompare makes a new one for every pair.
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const since = (f: FileEntry) => f.trashedAt ?? f.uploadedAt;

const ORDER: Record<ListSortKey, (a: FileEntry, b: FileEntry) => number> = {
  recent: (a, b) => since(b) - since(a),
  name: (a, b) => names.compare(a.name, b.name),
  date: (a, b) => b.date - a.date,
  size: (a, b) => b.size - a.size,
};

export function sortFiles(items: readonly FileEntry[], { key, reverse }: Sort): FileEntry[] {
  const sorted = [...items].sort(ORDER[key]);
  return reverse ? sorted.reverse() : sorted;
}

/** Pressing the column that already sorts turns it around. */
export const nextSort = (current: Sort, key: SortKey): Sort => ({
  key,
  reverse: current.key === key ? !current.reverse : false,
});
