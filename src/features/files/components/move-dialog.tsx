"use client";

import { Check, Folder, FolderInput, FolderPlus, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { Action } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  baseName,
  isInside,
  joinPath,
  libraryDb,
  sourceLabel,
  useLive,
  type FileEntry,
  type Source,
} from "@/features/library";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { canMoveIn, foldersOf, moveFiles, moveFolder, sharedSource, undoMove } from "../move-files";
import { folderNameProblem } from "../rename-folder";

async function loadSources(): Promise<Source[]> {
  return libraryDb().sources.toArray();
}

/**
 * "Move to…" for a selection: a folder picker (that can make a new folder)
 * and a toast with Undo. Offered only when every chosen file is in one source
 * that allows moves.
 */
export function useMoveTo(): {
  action: (entries: readonly FileEntry[], clear: () => void) => Action | null;
  /** The same for a whole folder: it keeps the folders inside it. `done` runs once it has moved. */
  folder: (source: Source, path: string, entries: readonly FileEntry[], done: () => void) => void;
  dialog: React.ReactNode;
} {
  const t = useT();
  const { data: sources } = useLive("move-sources", loadSources, [], {
    tables: ["sources"],
    throttleMs: 1000,
  });
  const [moving, setMoving] = useState<Moving | null>(null);
  return {
    folder: (source, folder, entries, done) => setMoving({ source, entries, folder, done }),
    action: (entries, clear) => {
      const id = sharedSource(entries);
      const source = sources.find((s) => s.id === id);
      if (!source || !canMoveIn(source)) return null;
      return {
        key: "move",
        label: t("files.moveShort"),
        icon: FolderInput,
        onSelect: () => {
          setMoving({ source, entries });
          clear();
        },
      };
    },
    dialog: (
      <MoveDialog
        folder={moving?.folder ?? null}
        onMoved={moving?.done}
        source={moving?.source ?? null}
        entries={moving?.entries ?? []}
        open={moving !== null}
        onClose={() => setMoving(null)}
      />
    ),
  };
}

interface Moving {
  source: Source;
  entries: readonly FileEntry[];
  /** Set when a whole folder moves. */
  folder?: string;
  done?: () => void;
}

function MoveDialog({
  folder: whole,
  onMoved,
  source,
  entries,
  open,
  onClose,
}: {
  folder: string | null;
  onMoved: (() => void) | undefined;
  source: Source | null;
  entries: readonly FileEntry[];
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const sourceId = source?.id ?? "";
  const { data: paths, loading } = useLive(
    `move-folders:${sourceId}`,
    async () =>
      sourceId
        ? (await libraryDb().files.where("sourceId").equals(sourceId).toArray())
            .filter((f) => !f.trashedAt)
            .map((f) => ({ path: f.path }))
        : [],
    [],
  );
  const [made, setMade] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setMade([]);
      setTarget("");
      setNaming(false);
      setName("");
      setProblem(null);
    }
  }

  const folders = [...new Set([...foldersOf(paths), ...made])]
    // A folder can't go into itself.
    .filter((f) => whole === null || !isInside(f, whole))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const top = source ? sourceLabel(source, t) : "";
  const label = (folder: string) => (folder ? folder.split("/").join(" / ") : top);

  const addFolder = () => {
    const clean = name.trim();
    const local = folderNameProblem(clean);
    if (local) return setProblem(t(`files.renameErr.${local}`));
    const path = joinPath(target, clean);
    setMade((m) => [...m, path]);
    setTarget(path);
    setNaming(false);
    setName("");
  };

  const move = async () => {
    if (!source) return;
    setBusy(true);
    try {
      const moved =
        whole === null
          ? await moveFiles(
              source.id,
              entries.map((f) => f.id),
              target,
            )
          : await moveFolder(source.id, whole, target);
      onClose();
      if (!moved.length) {
        toast(t("files.moveNothing"));
        return;
      }
      onMoved?.();
      toast.success(t("files.moved", { count: moved.length, folder: target ? baseName(target) : top }), {
        duration: 8000,
        action: {
          label: t("files.undo"),
          onClick: () => void undoMove(source.id, moved).then(() => toast(t("files.moveUndone"))),
        },
      });
    } catch (error) {
      toast.error(t("common.error", { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("files.moveTitle", { count: entries.length })}</DialogTitle>
          <DialogDescription>{t("files.moveBody")}</DialogDescription>
        </DialogHeader>
        {loading ? (
          <div role="status" aria-label={t("app.loading")} className="grid place-items-center py-6">
            <Loader2 aria-hidden="true" className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <ul
            aria-label={t("files.moveTo")}
            className="-mx-2 grid max-h-[45dvh] gap-0.5 overflow-y-auto px-2 py-1"
          >
            {folders.map((folder) => {
              const depth = folder ? folder.split("/").length : 0;
              const chosen = folder === target;
              return (
                <li key={folder}>
                  <button
                    type="button"
                    aria-pressed={chosen}
                    aria-label={label(folder)}
                    onClick={() => setTarget(folder)}
                    style={{ paddingInlineStart: `${String(0.5 + Math.min(depth, 6) * 1)}rem` }}
                    className={cn(
                      "flex h-10 w-full items-center gap-2.5 rounded-lg pr-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11",
                      chosen && "bg-tint font-medium",
                    )}
                  >
                    <Folder aria-hidden="true" className="size-5 shrink-0 fill-primary/20 text-primary" />
                    <span className="min-w-0 flex-1 truncate">{folder ? baseName(folder) : top}</span>
                    {chosen ? <Check aria-hidden="true" className="size-4 shrink-0 text-primary" /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {naming ? (
          <form
            className="grid gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              addFolder();
            }}
          >
            <div className="flex gap-2">
              <Input
                autoFocus
                value={name}
                maxLength={120}
                autoComplete="off"
                aria-label={t("files.newFolderLabel", { folder: label(target) })}
                aria-invalid={problem ? true : undefined}
                aria-describedby={problem ? "new-folder-problem" : undefined}
                onChange={(e) => {
                  setName(e.target.value);
                  setProblem(null);
                }}
              />
              <Button type="submit" variant="secondary" disabled={!name.trim()}>
                {t("files.newFolderAdd")}
              </Button>
            </div>
            {problem ? (
              <p id="new-folder-problem" role="alert" className="text-sm text-destructive">
                {problem}
              </p>
            ) : null}
          </form>
        ) : (
          <Button variant="outline" className="justify-start" onClick={() => setNaming(true)}>
            <FolderPlus aria-hidden="true" />
            {t("files.newFolder")}
          </Button>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void move()} disabled={busy || loading}>
            {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
            {t("files.moveHere")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
