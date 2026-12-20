/**
 * Google Photos as Google Takeout gives it (docs/adr/0013): photos in a folder
 * per year, the same photos again in a folder per album, and next to each a
 * JSON file with the date Google shows and whether it is a favourite. Folder
 * names are in the person's language, so the plan goes by content, not names.
 * Pure, for tests.
 */

export interface TakeoutFile {
  path: string;
  size: number;
}

export interface TakeoutPlan {
  /** Album copies of photos that are in a year folder too: not uploaded twice. */
  skip: string[];
  /** Albums by folder name, with the paths of the files that are uploaded for them. */
  albums: Record<string, string[]>;
  /** The JSON file of each photo or video that has one. */
  sidecars: Record<string, string>;
}

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const isJson = (path: string) => path.toLowerCase().endsWith(".json");

/** A copy number Google put in a name: "IMG(1).jpg" → ["IMG.jpg", "(1)"]. */
function copyNumber(name: string): [string, string] | null {
  const found = /^(.*)(\(\d+\))(\.[^.]*)?$/.exec(name);
  return found ? [`${found[1] ?? ""}${found[3] ?? ""}`, found[2] ?? ""] : null;
}

/**
 * Which JSON file belongs to a photo. Google writes "NAME.supplemental-metadata.json"
 * (or "NAME.json" before 2024), cuts the whole name at 51 characters, and puts a
 * copy number "(1)" before ".json".
 */
export function sidecarFor(media: string, jsons: readonly string[]): string | null {
  const stems = new Map(jsons.map((j) => [j.slice(0, -".json".length), j]));
  const tries: [string, string][] = [[media, ""]];
  const numbered = copyNumber(media);
  if (numbered) tries.push(numbered);
  // An edited copy ("IMG-edited.jpg", in the person's language) has the original's.
  const edited = /^(.*)-[^-.]+(\.[^.]*)$/.exec(media);
  if (edited) tries.push([`${edited[1] ?? ""}${edited[2] ?? ""}`, ""]);
  for (const [base, number] of tries) {
    for (const full of [`${base}.supplemental-metadata`, base]) {
      for (const [stem, json] of stems) {
        if (!number && stem === full) return json;
        // Cut short: what is left of the long name, then the copy number.
        if (!stem.endsWith(number)) continue;
        const kept = number ? stem.slice(0, -number.length) : stem;
        if (kept.length >= Math.min(base.length, 30) && full.startsWith(kept)) return json;
      }
    }
  }
  return null;
}

export function planTakeout(files: readonly TakeoutFile[]): TakeoutPlan {
  const media = files.filter((f) => !isJson(f.path));
  const byFolder = new Map<string, TakeoutFile[]>();
  for (const f of files) {
    const list = byFolder.get(folderOf(f.path)) ?? [];
    list.push(f);
    byFolder.set(folderOf(f.path), list);
  }
  const mediaIn = (folder: string) => (byFolder.get(folder) ?? []).filter((f) => !isJson(f.path)).length;

  // The same photo in several folders: the biggest folder keeps it (a year holds all its albums' photos).
  const same = new Map<string, TakeoutFile[]>();
  for (const f of media) {
    const key = `${nameOf(f.path)}\n${String(f.size)}`;
    same.set(key, [...(same.get(key) ?? []), f]);
  }
  const kept = new Map<string, string>();
  const skip: string[] = [];
  const albumFolders = new Set<string>();
  for (const copies of same.values()) {
    if (copies.length < 2) continue;
    const main = [...copies].sort(
      (a, b) => mediaIn(folderOf(b.path)) - mediaIn(folderOf(a.path)) || a.path.length - b.path.length,
    )[0];
    if (!main) continue;
    for (const copy of copies) {
      if (copy === main) continue;
      skip.push(copy.path);
      kept.set(copy.path, main.path);
      albumFolders.add(folderOf(copy.path));
    }
  }
  // Albums Google described with a metadata.json of their own, even with no photo in a year folder.
  const mains = new Set([...kept.values()].map(folderOf));
  for (const [folder, list] of byFolder) {
    if (mains.has(folder)) continue;
    const names = list.filter((f) => !isJson(f.path)).map((f) => nameOf(f.path));
    const loose = list.filter((f) => isJson(f.path) && !names.some((n) => sidecarFor(n, [nameOf(f.path)])));
    if (folder && names.length > 0 && loose.some((f) => nameOf(f.path) === "metadata.json"))
      albumFolders.add(folder);
  }

  const albums: Record<string, string[]> = {};
  for (const folder of albumFolders) {
    const paths = (byFolder.get(folder) ?? [])
      .filter((f) => !isJson(f.path))
      .map((f) => kept.get(f.path) ?? f.path);
    const name = nameOf(folder);
    albums[name] = [...new Set([...(albums[name] ?? []), ...paths])];
  }

  const sidecars: Record<string, string> = {};
  for (const [folder, list] of byFolder) {
    const jsons = list.filter((f) => isJson(f.path)).map((f) => nameOf(f.path));
    if (!jsons.length) continue;
    for (const f of list) {
      if (isJson(f.path)) continue;
      const json = sidecarFor(nameOf(f.path), jsons);
      if (json) sidecars[f.path] = folder ? `${folder}/${json}` : json;
    }
  }
  return { skip, albums, sidecars };
}

export interface TakeoutFacts {
  takenAt: number | null;
  favorite: boolean;
}

/** The date Google shows and the favourite star, from a JSON file. Null when it isn't one of Google's. */
export function readSidecar(text: string): TakeoutFacts | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const { photoTakenTime, favorited } = data as {
    photoTakenTime?: { timestamp?: unknown };
    favorited?: unknown;
  };
  const seconds = Number(photoTakenTime?.timestamp);
  return {
    // 0 stands for "unknown" in some exports.
    takenAt: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null,
    favorite: favorited === true,
  };
}
