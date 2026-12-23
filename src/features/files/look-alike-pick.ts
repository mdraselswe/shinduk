import type { FileEntry } from "@/features/library";

/** Which copies in groups of look-alike photos go to the Trash. Pure, for tests. */

type Group = readonly Pick<FileEntry, "id">[];

/** The groups with only the photos still in the library; one that is left alone is no group. */
export const stillThere = <T extends Pick<FileEntry, "id">>(
  groups: readonly (readonly T[])[],
  here: ReadonlySet<string>,
): T[][] => groups.map((g) => g.filter((f) => here.has(f.id))).filter((g) => g.length > 1);

/** The ticked ones, but never a whole group: then its first photo stays. */
export function keepOne(groups: readonly Group[], ticked: ReadonlySet<string>): Set<string> {
  const going = new Set<string>();
  for (const group of groups) {
    const all = group.every((f) => ticked.has(f.id));
    for (const [i, f] of group.entries()) if (ticked.has(f.id) && !(all && i === 0)) going.add(f.id);
  }
  return going;
}

/** Ticks or unticks one. Ticking the last one kept unticks another, so the person can swap which stays. */
export function toggleIn(group: Group, ticked: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(ticked);
  if (next.delete(id)) return next;
  next.add(id);
  if (group.every((f) => next.has(f.id))) {
    const other = group.find((f) => f.id !== id);
    if (other) next.delete(other.id);
  }
  return next;
}
