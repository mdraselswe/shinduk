"use client";

import { Download, Info, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { EmptyState } from "@/components/app/empty-state";
import { EmptyBox } from "@/components/illustrations/empty-box";
import { Screen } from "@/components/app/screen";
import type { Action } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { libraryDb, useLive, type FileEntry } from "@/features/library";
import { useT } from "@/i18n/client";
import { deleteForever, restoreFromTrash } from "../library-actions";
import { LIST_SORT_KEYS, sortFiles } from "../sort";
import { useSort } from "../sort-store";
import { useSelection, useSelectionKeys } from "../use-selection";
import { useFileActions } from "./file-actions";
import { FileList, FileListSkeleton } from "./file-list";
import { useFileMenu } from "./file-menu";
import { FileViewer } from "./file-viewer";
import { usePages } from "./load-more";
import { useViewMode, ViewToggle } from "./files-screen";
import { SelectionBar } from "./selection-bar";
import { SortButton } from "./sort-control";

async function loadTrash(): Promise<FileEntry[]> {
  // Only files in the trash have a number here, so only they are in this index.
  const items = await libraryDb().files.where("trashedAt").above(0).toArray();
  // Earlier versions of files are listed with the file (its details), not here.
  return items.filter((f) => !f.replacedBy);
}

export function TrashScreen() {
  const t = useT();
  const { data, loading } = useLive("trash", loadTrash, [], { keep: true });
  const [sort, setSort] = useSort("trash", { key: "recent", reverse: false });
  const items = sortFiles(data, sort);
  const { shown, more } = usePages(items);
  const [view, setView] = useViewMode();
  const [viewing, setViewing] = useState<string | null>(null);
  const [doomed, setDoomed] = useState<readonly FileEntry[] | null>(null);
  const actions = useFileActions();
  const selection = useSelection(items);
  useSelectionKeys(selection, setDoomed);

  const restore = async (entries: readonly FileEntry[]) => {
    await restoreFromTrash(entries.map((e) => e.id));
    toast.success(t("trash.restored", { count: entries.length }));
    selection.clear();
  };
  const remove = async () => {
    if (!doomed) return;
    try {
      const result = await deleteForever(doomed.map((e) => e.id));
      toast.success(t("trash.deleted", { count: result.deleted }), {
        description: result.kept ? t("trash.shared") : undefined,
      });
      selection.clear();
    } catch (error) {
      toast.error(t("common.error", { error: error instanceof Error ? error.message : String(error) }));
    }
  };

  const restoreAction = (entries: readonly FileEntry[]): Action => ({
    key: "restore",
    label: t("trash.restore"),
    icon: RotateCcw,
    onSelect: () => void restore(entries),
  });
  const deleteAction = (entries: readonly FileEntry[]): Action => ({
    key: "delete",
    label: t("trash.delete"),
    icon: Trash2,
    destructive: true,
    divide: true,
    onSelect: () => setDoomed(entries),
  });
  const entryActions = (entry: FileEntry): Action[] => [
    restoreAction([entry]),
    {
      key: "download",
      label: t("files.download"),
      icon: Download,
      onSelect: () => actions.download([entry]),
    },
    { key: "info", label: t("files.info"), icon: Info, onSelect: () => actions.info(entry) },
    deleteAction([entry]),
  ];
  const menu = useFileMenu(entryActions, (entry) => selection.toggle(entry.id));
  const empty = !loading && items.length === 0;

  return (
    <Screen
      title={t("trash.title")}
      {...(empty ? {} : { sub: t("trash.sub") })}
      actions={
        empty ? undefined : (
          <>
            <Button variant="destructive" onClick={() => setDoomed(items)}>
              {t("trash.emptyAll")}
            </Button>
            <SortButton keys={LIST_SORT_KEYS} sort={sort} onSort={setSort} />
            <div className="hidden rounded-(--control-radius) bg-card shadow-(--shadow-control) md:block">
              <ViewToggle view={view} onChange={setView} />
            </div>
          </>
        )
      }
    >
      {loading ? (
        <FileListSkeleton view={view} count={6} />
      ) : empty ? (
        <EmptyState
          art={<EmptyBox className="w-full" />}
          title={t("trash.empty")}
          body={t("trash.emptyBody")}
        />
      ) : (
        <>
          <FileList
            items={shown}
            view={view}
            selection={selection}
            onOpen={(entry) => setViewing(entry.id)}
            onMenu={menu.open}
          />
          {more}
        </>
      )}

      <SelectionBar
        selection={selection}
        actions={[restoreAction(selection.entries), deleteAction(selection.entries)]}
      />
      {menu.menu}
      <FileViewer
        items={items}
        viewing={viewing}
        onView={setViewing}
        toolsFor={entryActions}
        onDownload={(entry) => actions.download([entry])}
      />
      {actions.dialogs}
      <ConfirmDialog
        open={doomed !== null}
        onOpenChange={(o) => !o && setDoomed(null)}
        title={t("trash.confirmTitle", { count: doomed?.length ?? 0 })}
        body={t("trash.confirmBody")}
        confirmLabel={t("trash.delete")}
        cancelLabel={t("common.cancel")}
        destructive
        onConfirm={remove}
      />
    </Screen>
  );
}
