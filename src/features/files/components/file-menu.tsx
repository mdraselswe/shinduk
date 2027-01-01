"use client";

import { CircleCheck, Download, Info, Pencil, ScanText, Share2, Star, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { ActionMenu, type Action, type MenuAnchor } from "@/components/ui/action-menu";
import { features } from "@/config";
import { formatBytes, previewMode, type FileEntry } from "@/features/library";
import { useFormatter, useT } from "@/i18n/client";
import { setFavorite } from "../library-actions";
import { useSelectionTools } from "../selection-tools";
import type { useFileActions } from "./file-actions";
import { FileThumb, useDisplayName } from "./file-thumb";

/** `star`: how a screen stars files, when it shows one entry for several (Photos). */
type FileActions = ReturnType<typeof useFileActions> & {
  star?: (entries: readonly FileEntry[], on: boolean) => Promise<void>;
};

const starOf = (actions: FileActions) =>
  actions.star ??
  ((entries: readonly FileEntry[], on: boolean) =>
    setFavorite(
      entries.map((f) => f.id),
      on,
    ));

/** Words were read in it already, or it is a picture they can be read in. Nothing readable is kept of vault files. */
const hasWords = (entry: FileEntry) =>
  !entry.vault && (Boolean(entry.text) || ["image", "heic"].includes(previewMode(entry.name, entry.mime)));

/** The usual actions for one file, in menu order. */
export function useEntryActions(actions: FileActions): (entry: FileEntry) => Action[] {
  const t = useT();
  return (entry) => [
    { key: "share", label: t("files.share"), icon: Share2, onSelect: () => actions.share([entry]) },
    {
      key: "download",
      label: t("files.download"),
      icon: Download,
      onSelect: () => actions.download([entry]),
    },
    {
      key: "favorite",
      label: t(entry.favorite ? "files.unfavorite" : "files.favorite"),
      icon: Star,
      checked: entry.favorite ?? false,
      onSelect: () => void starOf(actions)([entry], !entry.favorite),
    },
    ...(entry.vault
      ? []
      : [
          {
            key: "rename",
            label: t("files.renameFile"),
            icon: Pencil,
            onSelect: () => actions.rename(entry),
          },
        ]),
    ...(features.readText && hasWords(entry)
      ? [{ key: "text", label: t("text.action"), icon: ScanText, onSelect: () => actions.text(entry) }]
      : []),
    { key: "info", label: t("files.info"), icon: Info, onSelect: () => actions.info(entry) },
    {
      key: "trash",
      label: t("files.trash"),
      icon: Trash2,
      destructive: true,
      divide: true,
      onSelect: () => actions.trash([entry]),
    },
  ];
}

/** The actions of the selection bar, for files in the library. */
export function useBulkActions(
  actions: FileActions,
  selection: { entries: readonly FileEntry[]; clear: () => void },
  /** "Move to…" (useMoveTo), when the screen offers it. */
  move?: (entries: readonly FileEntry[], clear: () => void) => Action | null,
): Action[] {
  const t = useT();
  const tools = useSelectionTools();
  const all = selection.entries;
  const starred = all.length > 0 && all.every((f) => f.favorite);
  return [
    { key: "share", label: t("files.share"), icon: Share2, onSelect: () => actions.share(all) },
    { key: "download", label: t("files.download"), icon: Download, onSelect: () => actions.download(all) },
    {
      key: "favorite",
      label: t(starred ? "files.unfavoriteShort" : "files.favoriteShort"),
      icon: Star,
      onSelect: () => void starOf(actions)(all, !starred).then(selection.clear),
    },
    ...(tools?.(all, selection.clear) ?? []),
    ...[move?.(all, selection.clear)].filter((a): a is Action => !!a),
    {
      key: "trash",
      label: t("files.trashShort"),
      icon: Trash2,
      destructive: true,
      onSelect: () => {
        actions.trash(all);
        selection.clear();
      },
    },
  ];
}

/**
 * One menu for every file of a screen: `open` shows it for a file, next to
 * the button or at the pointer. `onSelect` adds "Select" for phones.
 */
export function useFileMenu(
  actionsFor: (entry: FileEntry) => readonly Action[],
  onSelect: (entry: FileEntry) => void,
): { open: (entry: FileEntry, anchor: MenuAnchor) => void; menu: ReactNode } {
  const t = useT();
  const [target, setTarget] = useState<{
    anchor: MenuAnchor;
    title: string;
    actions: Action[];
    entry: FileEntry;
  }>();
  const [open, setOpen] = useState(false);
  return {
    open: (entry, anchor) => {
      setTarget({
        entry,
        anchor,
        title: entry.vault ? t("common.more") : entry.name,
        actions: [
          { key: "select", label: t("files.selectOne"), icon: CircleCheck, onSelect: () => onSelect(entry) },
          ...actionsFor(entry),
        ],
      });
      setOpen(true);
    },
    menu: target ? (
      <ActionMenu
        open={open}
        onClose={() => setOpen(false)}
        anchor={target.anchor}
        title={target.title}
        header={<FileHeading entry={target.entry} />}
        actions={target.actions}
      />
    ) : null,
  };
}

/** A file's picture, name, size and date: the top of its sheet. */
export function FileHeading({ entry }: { entry: FileEntry }) {
  const fmt = useFormatter();
  const name = useDisplayName(entry);
  return (
    <div className="flex items-center gap-3 border-b pb-4">
      <FileThumb entry={entry} className="size-12 shrink-0 rounded-lg" iconClassName="size-6" />
      <div className="min-w-0">
        <p className="truncate text-base font-medium">{name}</p>
        <p className="text-[0.8125rem] text-muted-foreground nums">
          {formatBytes(entry.size)}, {fmt.date(entry.date, { dateStyle: "medium" })}
        </p>
      </div>
    </div>
  );
}
