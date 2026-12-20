import type { DBCore, DBCoreMutateRequest, Middleware } from "dexie";
import type { IndexSnapshot } from "./types";

/**
 * Which files changed since the last whole index backup (ADR 0008), so a
 * backup can send only those. Every write to `files`, from anywhere in the
 * app, leaves the file's id in `changes` in the same transaction: either both
 * are kept or neither.
 */
export interface FileChange {
  id: string;
  /** Different for every write: a file changed again while a backup was on its way stays listed. */
  mark: number;
}

/** In place of a list: so many files changed at once that only a whole backup makes sense. */
export const EVERYTHING = "*";
/** More changes than this go out as a whole backup. */
const MAX_CHANGES = 2000;
/** Changes are sent each time again until the next whole backup, so they must stay small next to it. */
const MAX_SHARE = 1 / 5;
/** A whole backup at least this often, whatever happens. */
const WHOLE_EVERY_MS = 7 * 24 * 60 * 60_000;

/** The last whole backup of this device, which later changes build on. */
export interface IndexBase {
  messageId: number;
  at: number;
}

/** May a backup send only the changes? Pure, for tests. */
export function changesAreEnough(
  base: IndexBase | undefined,
  changes: readonly Pick<FileChange, "id">[],
  files: number,
  now = Date.now(),
): base is IndexBase {
  if (!base || now < base.at || now - base.at >= WHOLE_EVERY_MS) return false;
  return (
    changes.length <= Math.min(MAX_CHANGES, files * MAX_SHARE) && !changes.some((c) => c.id === EVERYTHING)
  );
}

/** A whole backup with the changes sent after it: what a whole backup would have been then. Pure. */
export function applyChanges(whole: IndexSnapshot, later: IndexSnapshot): IndexSnapshot {
  const files = new Map(whole.files.map((f) => [f.id, f]));
  for (const id of later.changes?.gone ?? []) files.delete(id);
  for (const file of later.files) files.set(file.id, file);
  const { changes: _, ...rest } = later;
  return { ...rest, files: [...files.values()] };
}

function changedIds(req: DBCoreMutateRequest): string[] {
  if (req.type === "deleteRange") return [EVERYTHING];
  const ids =
    req.type === "delete"
      ? (req.keys as string[])
      : (req.values as { id: string }[]).map((value) => value.id);
  return ids.length > MAX_CHANGES ? [EVERYTHING] : ids;
}

export const noteFileChanges: Middleware<DBCore> = {
  stack: "dbcore",
  name: "noteFileChanges",
  create: (core) => ({
    ...core,
    transaction: (stores, mode, options) =>
      core.transaction(
        mode === "readwrite" && stores.includes("files") && !stores.includes("changes")
          ? [...stores, "changes"]
          : stores,
        mode,
        options,
      ),
    table: (name) => {
      const table = core.table(name);
      if (name !== "files") return table;
      return {
        ...table,
        mutate: (req) =>
          table.mutate(req).then((result) => {
            const mark = Date.now() + Math.random();
            return core
              .table("changes")
              .mutate({
                type: "put",
                trans: req.trans,
                values: changedIds(req).map((id): FileChange => ({ id, mark })),
              })
              .then(() => result);
          }),
      };
    },
  }),
};
