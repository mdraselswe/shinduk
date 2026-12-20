import type { FileEntry } from "@/features/library";

/** How long and how many earlier versions of a file are kept. */
export const KEEP_VERSIONS = 10;
export const KEEP_VERSIONS_FOR = 365 * 24 * 60 * 60 * 1000;

type Version = Pick<FileEntry, "id" | "replacedBy" | "trashedAt">;

/**
 * Which earlier versions to delete: older than a year since they were
 * replaced, or more than KEEP_VERSIONS behind the file. Pure.
 */
export function versionsToDrop(versions: readonly Version[], now: number): string[] {
  const byId = new Map(versions.map((v) => [v.id, v]));
  const depths = new Map<string, number>();
  const depth = (v: Version): number => {
    const known = depths.get(v.id);
    if (known !== undefined) return known;
    let steps = 1;
    let at = v;
    const seen = new Set([v.id]);
    for (;;) {
      const newer = at.replacedBy ? byId.get(at.replacedBy) : undefined;
      if (!newer || seen.has(newer.id)) break;
      seen.add(newer.id);
      steps += 1;
      at = newer;
    }
    depths.set(v.id, steps);
    return steps;
  };
  return versions
    .filter((v) => depth(v) > KEEP_VERSIONS || now - (v.trashedAt ?? now) > KEEP_VERSIONS_FOR)
    .map((v) => v.id);
}
