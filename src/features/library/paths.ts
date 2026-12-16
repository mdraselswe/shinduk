/**
 * Pure helpers for the virtual folder tree. Paths are POSIX-style, relative to
 * a backup source root, without a leading or trailing slash: "Photos/2024/a.jpg".
 */

/** Normalises any user/OS path into the library's POSIX form. */
export function normalizePath(input: string): string {
  const parts: string[] = [];
  for (const raw of input.replaceAll("\\", "/").split("/")) {
    const part = raw.trim();
    if (part === "" || part === ".") continue;
    if (part === "..") {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join("/");
}

export function joinPath(...segments: string[]): string {
  return normalizePath(segments.filter(Boolean).join("/"));
}

/** "a/b/c.txt" → "a/b"; "c.txt" → "". */
export function parentPath(path: string): string {
  const i = path.lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
}

/** "a/b/c.txt" → "c.txt". */
export function baseName(path: string): string {
  const i = path.lastIndexOf("/");
  return i === -1 ? path : path.slice(i + 1);
}

/** "photo.final.JPG" → "jpg"; "README" → "". */
export function extension(name: string): string {
  const base = baseName(name);
  const i = base.lastIndexOf(".");
  return i <= 0 ? "" : base.slice(i + 1).toLowerCase();
}

/** Every ancestor folder of a file path, nearest last: "a/b/c.txt" → ["a", "a/b"]. */
export function ancestors(path: string): string[] {
  const parts = parentPath(path).split("/").filter(Boolean);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

/** True when `path` is inside folder `folder` (any depth). The root "" contains everything. */
export function isInside(path: string, folder: string): boolean {
  return folder === "" || path === folder || path.startsWith(`${folder}/`);
}

export interface FolderSummary {
  path: string;
  name: string;
  fileCount: number;
  totalSize: number;
  latest: number;
}

interface TreeItem {
  path: string;
  size: number;
  modifiedAt: number;
}

/**
 * Lists the direct children of `folder`: sub-folders (with recursive totals)
 * and files. Used by the folder view.
 */
export function listFolder<T extends TreeItem>(
  items: readonly T[],
  folder: string,
): { folders: FolderSummary[]; files: T[] } {
  const folders = new Map<string, FolderSummary>();
  const files: T[] = [];
  const prefix = folder === "" ? "" : `${folder}/`;
  for (const item of items) {
    if (!item.path.startsWith(prefix)) continue;
    const rest = item.path.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash === -1) {
      files.push(item);
      continue;
    }
    const name = rest.slice(0, slash);
    const path = prefix + name;
    const summary = folders.get(path) ?? { path, name, fileCount: 0, totalSize: 0, latest: 0 };
    summary.fileCount += 1;
    summary.totalSize += item.size;
    summary.latest = Math.max(summary.latest, item.modifiedAt);
    folders.set(path, summary);
  }
  return {
    folders: [...folders.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    files,
  };
}

/** Makes a file name unique among `taken` by adding " (2)", " (3)"… before the extension. */
export function uniqueName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  const ext = extension(name);
  const stem = ext ? name.slice(0, -(ext.length + 1)) : name;
  for (let n = 2; ; n += 1) {
    const candidate = ext ? `${stem} (${n}).${ext}` : `${stem} (${n})`;
    if (!taken.has(candidate)) return candidate;
  }
}
