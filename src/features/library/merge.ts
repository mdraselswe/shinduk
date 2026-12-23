import type {
  AlbumEntry,
  AlbumItem,
  AlbumsSnapshot,
  AlbumTombstone,
  DropEntry,
  FileEntry,
  ForgottenFile,
  ShareEntry,
  Source,
  VaultKeys,
} from "./types";

/**
 * Merging another device's index backup (ADR 0010). Pure, for tests; applied
 * by mergeSnapshot. A file is never added twice or dropped here: only where
 * it shows (folder, name, trash, favourite) can change, the newer side winning.
 */

/** What of a file to take from another device's copy: its newer folder, name, trash and favourite. */
export function newerFileChanges(
  local: FileEntry,
  remote: FileEntry,
): Pick<
  FileEntry,
  "path" | "name" | "originPath" | "trashedAt" | "replacedBy" | "favorite" | "changedAt"
> | null {
  const theirs = remote.changedAt ?? 0;
  if (theirs <= (local.changedAt ?? 0)) return null;
  // The vault's paths are encrypted with its key: both copies share it, but a vault file never moves.
  if (local.vault !== remote.vault || local.sourceId !== remote.sourceId) return null;
  return {
    path: remote.path,
    name: remote.name,
    originPath: remote.originPath,
    trashedAt: remote.trashedAt,
    replacedBy: remote.replacedBy,
    favorite: remote.favorite,
    changedAt: theirs,
  };
}

const MAX_FORGOTTEN = 20_000;

/** Both lists of files a folder no longer backs up, each version once, the newest last. */
export function mergeForgotten(
  a: readonly ForgottenFile[] = [],
  b: readonly ForgottenFile[] = [],
): ForgottenFile[] {
  const all = new Map([...a, ...b].map((f) => [`${f.key}:${String(f.size)}:${String(f.modifiedAt)}`, f]));
  return [...all.values()].slice(-MAX_FORGOTTEN);
}

/** A source both devices have: the other's newer name, or that its backup was stopped. */
export function newerSourceChanges(local: Source, remote: Source): Partial<Source> | null {
  // Files moved into the vault on either device stay out of the backup.
  const vaulted = [...new Set([...(local.vaulted ?? []), ...(remote.vaulted ?? [])])];
  const forgotten = mergeForgotten(local.forgotten, remote.forgotten);
  const more =
    vaulted.length > (local.vaulted?.length ?? 0) || forgotten.length > (local.forgotten?.length ?? 0)
      ? { ...(vaulted.length ? { vaulted } : {}), ...(forgotten.length ? { forgotten } : {}) }
      : null;
  if ((remote.changedAt ?? 0) <= (local.changedAt ?? 0)) return more;
  return {
    label: remote.label,
    changedAt: remote.changedAt,
    ...(remote.removedAt ? { removedAt: remote.removedAt, autoSync: false } : {}),
    ...more,
  };
}

/**
 * The vault's wrapped keys from two devices: the newer password and the newer
 * recovery key. Only for the same vault (the same salt): another vault's keys
 * could not open the files here. Null when there is nothing newer.
 */
export function newerVaultKeys(local: VaultKeys, remote: VaultKeys): VaultKeys | null {
  if (local.salt !== remote.salt || local.createdAt !== remote.createdAt) return null;
  const password = (remote.passwordAt ?? 0) > (local.passwordAt ?? 0);
  const recovery = (remote.recoveryAt ?? 0) > (local.recoveryAt ?? 0);
  if (!password && !recovery) return null;
  return {
    ...local,
    ...(password ? { byPassword: remote.byPassword, passwordAt: remote.passwordAt } : {}),
    ...(recovery ? { byRecovery: remote.byRecovery, recoveryAt: remote.recoveryAt } : {}),
  };
}

/** Both lists of vaults, each once with its newest password; null when `mine` has it all. Pure. */
export function mergeVaults(mine: readonly VaultKeys[], theirs: readonly VaultKeys[]): VaultKeys[] | null {
  const out = [...mine];
  let changed = false;
  for (const keys of theirs) {
    const at = out.findIndex((k) => k.salt === keys.salt);
    const here = out[at];
    const next = here ? newerVaultKeys(here, keys) : keys;
    if (!next) continue;
    if (here) out[at] = next;
    else out.push(next);
    changed = true;
  }
  return changed ? out : null;
}

/**
 * A vault file without what tells its content: the index is not encrypted, and
 * a fingerprint would let whoever reads it confirm that a known file is there.
 */
export const withoutMarks = (file: FileEntry): FileEntry =>
  file.vault && (file.hash !== null || file.quick) ? { ...file, hash: null, quick: "" } : file;

/** Links that ended longer ago than this are not passed on. */
export const ENDED_SHARES_MS = 30 * 24 * 60 * 60_000;

/** Links to write here: new ones, and those revoked on the other device (they end sooner). */
export function newerShares(local: readonly ShareEntry[], remote: readonly ShareEntry[], now: number) {
  const mine = new Map(local.map((s) => [s.id, s]));
  return remote.flatMap((s) => {
    const here = mine.get(s.id);
    if (here) return s.expiresAt < here.expiresAt ? [{ ...here, expiresAt: s.expiresAt }] : [];
    return s.expiresAt > now - ENDED_SHARES_MS ? [s] : [];
  });
}

/**
 * Guest folders from another device: new ones, new guests, longer links and
 * more space, revoked links (never undone), and closing or opening again
 * (the later one counts).
 */
export function newerDrops(local: readonly DropEntry[], remote: readonly DropEntry[]): DropEntry[] {
  const mine = new Map(local.map((d) => [d.id, d]));
  return remote.flatMap((d) => {
    const here = mine.get(d.id);
    if (!here) return [d];
    const guests = links(here.guests, d.guests);
    const views = links(here.views ?? [], d.views ?? []);
    const closedAt = Math.max(here.closedAt ?? 0, d.closedAt ?? 0);
    const reopenedAt = Math.max(here.reopenedAt ?? 0, d.reopenedAt ?? 0);
    if (!guests && !views && closedAt === (here.closedAt ?? 0) && reopenedAt === (here.reopenedAt ?? 0))
      return [];
    return [
      {
        ...here,
        ...(guests ? { guests } : {}),
        ...(views ? { views } : {}),
        ...(closedAt ? { closedAt } : {}),
        ...(reopenedAt ? { reopenedAt } : {}),
      },
    ];
  });
}

/** A folder's links with another device's added, its stops, and more time or space; null when nothing changes. */
function links<T extends { id: string; expiresAt: number; quota?: number; revokedAt?: number }>(
  here: readonly T[],
  there: readonly T[],
): T[] | null {
  const all = new Map(here.map((l) => [l.id, l]));
  let changed = false;
  for (const l of there) {
    const had = all.get(l.id);
    if (!had) {
      all.set(l.id, l);
      changed = true;
      continue;
    }
    const revoked = l.revokedAt !== undefined && had.revokedAt === undefined;
    const longer = l.expiresAt > had.expiresAt;
    const larger = (l.quota ?? 0) > (had.quota ?? 0);
    if (!revoked && !longer && !larger) continue;
    all.set(l.id, {
      ...had,
      ...(revoked ? { revokedAt: l.revokedAt } : {}),
      ...(longer ? { expiresAt: l.expiresAt } : {}),
      ...(larger ? { quota: l.quota } : {}),
    });
    changed = true;
  }
  return changed ? [...all.values()] : null;
}

export const MAX_ALBUM_TOMBSTONES = 2000;

/** Both lists of deleted albums, the later time kept for each. */
export function mergeTombstones(
  a: readonly AlbumTombstone[],
  b: readonly AlbumTombstone[],
): AlbumTombstone[] {
  const byId = new Map<string, number>();
  for (const t of [...a, ...b]) byId.set(t.id, Math.max(byId.get(t.id) ?? 0, t.at));
  return [...byId]
    .map(([id, at]) => ({ id, at }))
    .sort((x, y) => x.at - y.at)
    .slice(-MAX_ALBUM_TOMBSTONES);
}

export interface AlbumMergePlan {
  /** Albums to write, each with its whole list of items (it replaces the one here). */
  put: { album: AlbumEntry; items: AlbumItem[] }[];
  /** Albums to delete here (another device deleted them after their last change here). */
  drop: string[];
  tombstones: AlbumTombstone[];
}

/** Albums by id: the newer `updatedAt` wins, with its items; a deletion wins over older changes. */
export function planAlbumMerge(
  local: { albums: readonly AlbumEntry[]; tombstones: readonly AlbumTombstone[] },
  remote: AlbumsSnapshot | undefined,
): AlbumMergePlan {
  const tombstones = mergeTombstones(local.tombstones, remote?.deleted ?? []);
  const deletedAt = new Map(tombstones.map((t) => [t.id, t.at]));
  const mine = new Map(local.albums.map((a) => [a.id, a]));
  const put: AlbumMergePlan["put"] = [];
  for (const album of remote?.albums ?? []) {
    const gone = deletedAt.get(album.id);
    if (gone !== undefined && gone >= album.updatedAt) continue;
    const here = mine.get(album.id);
    if (here && here.updatedAt >= album.updatedAt) continue;
    put.push({ album, items: (remote?.items ?? []).filter((i) => i.albumId === album.id) });
  }
  const drop = local.albums
    .filter((a) => {
      const gone = deletedAt.get(a.id);
      return gone !== undefined && gone >= a.updatedAt;
    })
    .map((a) => a.id);
  return { put, drop, tombstones };
}
