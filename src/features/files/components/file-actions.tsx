"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatBytes, libraryDb, useLive, type FileEntry, sourceLabel } from "@/features/library";
import { TextDialog } from "@/features/read-text";
import { ShareDialog, type ShareTarget } from "@/features/share";
import { useFormatter, useT } from "@/i18n/client";
import { missingOnTelegram, saveFile, saveZip, zipItems } from "../file-io";
import { forgetMissing, moveToTrash, restoreFromTrash } from "../library-actions";
import { renameFile } from "../move-files";
import { pictureBlob } from "../opened";
import { EarlierVersions } from "./earlier-versions";
import { displayNameOf, useDisplayName } from "./file-thumb";
import { RenameDialog } from "./rename-dialog";

/**
 * The common file actions with their dialogs and toasts. Render `dialogs`
 * once in the screen.
 */
export function useFileActions(): {
  download: (entries: readonly FileEntry[]) => void;
  /** One ZIP with these files; `paths` are their names inside it (folders kept). */
  downloadZip: (entries: readonly FileEntry[], zipName: string, paths?: readonly string[]) => Promise<void>;
  /** `group`: the album or person these files are; it names the link and its ZIP. */
  share: (entries: readonly FileEntry[], group?: string) => void;
  info: (entry: FileEntry) => void;
  rename: (entry: FileEntry) => void;
  /** The words in a picture or a scan. */
  text: (entry: FileEntry) => void;
  trash: (entries: readonly FileEntry[]) => void;
  dialogs: ReactNode;
} {
  const t = useT();
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null);
  const [infoEntry, setInfoEntry] = useState<FileEntry | null>(null);
  const [textEntry, setTextEntry] = useState<FileEntry | null>(null);
  const [renamed, setRenamed] = useState<FileEntry | null>(null);
  const [renaming, setRenaming] = useState(false);

  const downloadZip = async (entries: readonly FileEntry[], zipName: string, paths?: readonly string[]) => {
    const id = toast.loading(t("files.zipping", { count: entries.length }));
    try {
      const names = paths ?? (await Promise.all(entries.map(displayNameOf)));
      const saved = await saveZip(zipItems(entries, names), zipName, {
        onProgress: (done, total) =>
          toast.loading(
            `${t("files.zipping", { count: entries.length })} ${String(Math.round((done / Math.max(1, total)) * 100))}%`,
            { id },
          ),
      });
      if (saved) toast.success(t("files.downloaded", { name: zipName }), { id });
      else toast.dismiss(id);
    } catch (error) {
      toast.error(
        error instanceof Error && error.message === "zip-too-big"
          ? t("files.zipTooBig")
          : t("files.downloadFailed"),
        { id },
      );
    }
  };

  const download = (entries: readonly FileEntry[]) => {
    if (entries.length > 1) {
      void downloadZip(entries, `${t("files.zipName")} ${new Date().toISOString().slice(0, 10)}.zip`);
      return;
    }
    void (async () => {
      for (const entry of entries) {
        const name = await displayNameOf(entry);
        const id = toast.loading(t("files.downloading", { name }));
        try {
          const saved = await saveFile(entry, name, {
            onProgress: (done, total) =>
              toast.loading(
                `${t("files.downloading", { name })} ${String(Math.round((done / Math.max(1, total)) * 100))}%`,
                { id },
              ),
          });
          if (saved) toast.success(t("files.downloaded", { name }), { id });
          else toast.dismiss(id);
        } catch {
          toast.error(t("files.downloadFailed"), { id });
          // Deleted for good on another device before this one heard: offer to take it off the list.
          if (await missingOnTelegram(entry))
            toast.error(t("files.goneOnTelegram"), {
              id,
              duration: 15_000,
              action: {
                label: t("files.forgetMissing"),
                onClick: () =>
                  void forgetMissing([entry.id]).then(() => toast.success(t("files.forgotMissing"))),
              },
            });
        }
      }
    })();
  };

  const share = (entries: readonly FileEntry[], group?: string) => {
    void Promise.all(entries.map(displayNameOf)).then((names) =>
      setShareTarget({ entries: [...entries], names, ...(group ? { group } : {}) }),
    );
  };

  const trash = (entries: readonly FileEntry[]) => {
    const ids = entries.map((e) => e.id);
    void moveToTrash(ids).then(() =>
      toast(t("files.trashed", { count: ids.length }), {
        action: { label: t("files.undo"), onClick: () => void restoreFromTrash(ids) },
      }),
    );
  };

  return {
    download,
    downloadZip,
    share,
    info: setInfoEntry,
    rename: (entry) => {
      setRenamed(entry);
      setRenaming(true);
    },
    text: setTextEntry,
    trash,
    dialogs: (
      <>
        <ShareDialog target={shareTarget} onClose={() => setShareTarget(null)} />
        <InfoDialog entry={infoEntry} onClose={() => setInfoEntry(null)} download={download} />
        <TextDialog
          entry={textEntry}
          load={(entry) =>
            pictureBlob(entry, { signal: new AbortController().signal, onProgress: () => undefined })
          }
          onClose={() => setTextEntry(null)}
        />
        {renamed ? (
          <RenameDialog
            open={renaming}
            onOpenChange={setRenaming}
            kind="file"
            current={renamed.name}
            onRename={(name) => renameFile(renamed, name)}
          />
        ) : null}
      </>
    ),
  };
}

function InfoDialog({
  entry,
  onClose,
  download,
}: {
  entry: FileEntry | null;
  onClose: () => void;
  download: (entries: readonly FileEntry[]) => void;
}) {
  return (
    <Dialog open={entry !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>{entry ? <InfoBody entry={entry} download={download} /> : null}</DialogContent>
    </Dialog>
  );
}

function InfoBody({
  entry,
  download,
}: {
  entry: FileEntry;
  download: (entries: readonly FileEntry[]) => void;
}) {
  const t = useT();
  const fmt = useFormatter();
  const name = useDisplayName(entry);
  const path = useDisplayName({ name: entry.path, vault: entry.vault });
  const { data: source } = useLive(
    `source-${entry.sourceId}`,
    async () => {
      const found = await libraryDb().sources.get(entry.sourceId);
      return found ? sourceLabel(found, t) : null;
    },
    null,
  );
  const rows: [string, string][] = [
    [t("files.info.path"), path],
    [t("files.info.size"), formatBytes(entry.size)],
    ...(entry.takenAt ? [[t("files.info.taken"), fmt.dateTime(entry.takenAt)] as [string, string]] : []),
    [t("files.info.modified"), fmt.dateTime(entry.modifiedAt)],
    [t("files.info.uploaded"), fmt.dateTime(entry.uploadedAt)],
    ...(entry.width && entry.height
      ? [[t("files.info.dimensions"), `${String(entry.width)} × ${String(entry.height)}`] as [string, string]]
      : []),
    ...(source ? [[t("files.info.source"), source] as [string, string]] : []),
  ];
  return (
    <>
      <DialogHeader>
        <DialogTitle className="break-words">{name}</DialogTitle>
      </DialogHeader>
      <dl className="grid divide-y text-[0.9375rem] md:text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-6 py-2.5 first:pt-0 last:pb-0">
            <dt className="shrink-0 text-muted-foreground">{k}</dt>
            <dd className="min-w-0 text-right break-words nums">{v}</dd>
          </div>
        ))}
      </dl>
      {entry.parts.length > 1 ? (
        <p className="text-xs text-muted-foreground">
          {t("files.info.parts", { count: entry.parts.length })}
        </p>
      ) : null}
      <EarlierVersions entry={entry} download={download} />
    </>
  );
}
