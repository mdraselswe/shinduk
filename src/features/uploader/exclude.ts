/**
 * Exclude rules for folder backups. A rule is a simple glob matched against
 * every path segment (`node_modules`, `*.tmp`, `~$*`) or, when it contains a
 * slash, against the whole relative path (`Photos/cache/**`).
 *
 * Supported wildcards: `*` (anything but "/"), `**` (anything), `?` (one char).
 * Matching is case-insensitive, like Windows and macOS file systems.
 */

export const DEFAULT_EXCLUDES: readonly string[] = [
  "node_modules",
  ".git",
  ".svn",
  ".DS_Store",
  "Thumbs.db",
  "desktop.ini",
  "$RECYCLE.BIN",
  "System Volume Information",
  "*.tmp",
  "*.temp",
  "*.crdownload",
  "*.part",
  "~$*",
  ".~lock.*",
];

function globToRegExp(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob.charAt(i);
    if (ch === "*") {
      if (glob.charAt(i + 1) === "*") {
        out += ".*";
        i += 1;
        if (glob.charAt(i + 1) === "/") i += 1;
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`, "i");
}

export interface ExcludeMatcher {
  (relativePath: string): boolean;
}

/** Compiles rules once; returns a function that tells whether a path is excluded. */
export function compileExcludes(rules: readonly string[]): ExcludeMatcher {
  const segmentRules: RegExp[] = [];
  const pathRules: RegExp[] = [];
  for (const raw of rules) {
    const rule = raw.trim().replace(/^\/+|\/+$/g, "");
    if (rule === "" || rule.startsWith("#")) continue;
    (rule.includes("/") ? pathRules : segmentRules).push(globToRegExp(rule));
  }
  return (relativePath) => {
    const path = relativePath.replace(/^\/+/, "");
    if (pathRules.some((r) => r.test(path))) return true;
    return path.split("/").some((segment) => segmentRules.some((r) => r.test(segment)));
  };
}

/** Parses a textarea (one rule per line) into a clean rule list. */
export function parseExcludeText(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l !== "" && !l.startsWith("#")),
    ),
  ];
}
