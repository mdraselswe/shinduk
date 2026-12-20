"use client";

import { FileArchive, FolderDown, FolderSync } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { ListRow } from "@/components/app/list-group";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { diskPathOf, formatBytes, sourceLabel, type FileEntry, type Source } from "@/features/library";
import { folderHandle } from "@/features/uploader";
import { useT } from "@/i18n/client";
import { askToChange, canChangeFolders, pickFolderToFill } from "@/infrastructure/native";
import type { RestoreItem } from "../restore-folder";
import { runRestore, restoreTask } from "../restore-task";

export interface FolderDownload {
  source: Source;
  /** The folder's name, as the person sees it. */
  title: string;
  files: readonly FileEntry[];
  /** What to cut off the files' paths to get their place inside this folder. */
  prefix: string;
}

/** A folder to the disk: back where it was, into a folder of choice, or as one ZIP. */
export function FolderDownloadDialog({
  folder,
  onClose,
  onZip,
}: {
  folder: FolderDownload | null;
  onClose: () => void;
  onZip: (folder: FolderDownload) => void;
}) {
  return (
    <Dialog open={folder !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        {folder ? <Choices folder={folder} onClose={onClose} onZip={onZip} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Choices({
  folder,
  onClose,
  onZip,
}: {
  folder: FolderDownload;
  onClose: () => void;
  onZip: (folder: FolderDownload) => void;
}) {
  const t = useT();
  const restoring = useSyncExternalStore(
    restoreTask.subscribe,
    restoreTask.getSnapshot,
    restoreTask.serverSnapshot,
  );
  const [places, setPlaces] = useState<{ any: boolean; old: FileSystemDirectoryHandle | null }>({
    any: false,
    old: null,
  });
  const { source, title, files, prefix } = folder;
  const sourceId = source.kind === "folder" ? source.id : null;

  useEffect(() => {
    let live = true;
    void (async () => {
      const any = await canChangeFolders().catch(() => false);
      const old = any && sourceId ? await folderHandle(sourceId) : null;
      if (live) setPlaces({ any, old });
    })();
    return () => {
      live = false;
    };
  }, [sourceId]);

  const restore = async (root: FileSystemDirectoryHandle, items: RestoreItem[]) => {
    const name = root.name;
    const count = items.length;
    const words = (done: number, total: number) =>
      t("restore.working", { done: formatBytes(done), total: formatBytes(total) });
    const action = { label: t("common.cancel"), onClick: () => restoreTask.stop() };
    const id = toast.loading(t("restore.starting", { count }), { action });
    let said = 0;
    try {
      const result = await runRestore(root, items, (done, total) => {
        if (Date.now() - said < 500) return;
        said = Date.now();
        toast.loading(words(done, total), { id, action });
      });
      const end = { id, action: undefined };
      if (!result) toast(t("restore.stopped"), end);
      else if (result.failed.length)
        toast.warning(t("restore.partly", { count: result.failed.length }), { ...end, duration: 15_000 });
      else if (!result.written) toast.success(t("restore.allThere"), end);
      else
        toast.success(t("restore.done", { count: result.written, name }), {
          ...end,
          ...(result.renamed ? { description: t("restore.renamed", { count: result.renamed }) } : {}),
        });
    } catch (error) {
      console.warn("Restore:", error);
      const kind = error instanceof DOMException ? error.name : "";
      toast.error(
        t(
          kind === "QuotaExceededError"
            ? "restore.full"
            : kind === "NotAllowedError"
              ? "restore.refused"
              : "files.downloadFailed",
        ),
        { id, action: undefined },
      );
    }
  };

  const putBack = async (root: FileSystemDirectoryHandle) => {
    onClose();
    if (!(await askToChange(root, "restore"))) return void toast.error(t("restore.refused"));
    await restore(
      root,
      files.map((entry) => ({ entry, path: diskPathOf(entry) })),
    );
  };
  const putInto = async () => {
    onClose();
    const root = await pickFolderToFill();
    if (!root) return;
    // Chosen again to carry on, or a folder made for it: no second one inside.
    const into = root.name === title ? "" : `${title.replaceAll("/", "_")}/`;
    await restore(
      root,
      files.map((entry) => ({ entry, path: into + entry.path.slice(prefix.length) })),
    );
  };
  const say = (error: unknown) => {
    console.warn("Restore:", error);
    toast.error(t("restore.refused"));
  };

  const { any, old } = places;
  const none = files.length === 0;
  return (
    <>
      <DialogHeader>
        <DialogTitle className="break-words">{t("restore.title", { name: title })}</DialogTitle>
        <DialogDescription className="nums">
          {t("restore.body", {
            count: files.length,
            size: formatBytes(files.reduce((sum, f) => sum + f.size, 0)),
          })}
        </DialogDescription>
      </DialogHeader>
      <div className="divide-y overflow-hidden rounded-2xl bg-muted/60">
        {old ? (
          <ListRow
            icon={FolderSync}
            title={t("restore.back")}
            sub={t("restore.backSub", { name: sourceLabel(source, t) })}
            onClick={() => void putBack(old).catch(say)}
            disabled={none || restoring}
          />
        ) : null}
        {any ? (
          <ListRow
            icon={FolderDown}
            title={t("restore.choose")}
            sub={t("restore.chooseSub")}
            onClick={() => void putInto().catch(say)}
            disabled={none || restoring}
          />
        ) : null}
        <ListRow
          icon={FileArchive}
          title={t("restore.zip")}
          sub={t("restore.zipSub")}
          onClick={() => {
            onClose();
            onZip(folder);
          }}
          disabled={none}
        />
      </div>
      {restoring ? <p className="text-sm text-muted-foreground">{t("restore.busy")}</p> : null}
    </>
  );
}
