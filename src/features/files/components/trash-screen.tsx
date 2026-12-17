"use client";

import { RotateCcw, Trash2, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { ScreenHeader } from "@/components/app/screen-header";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { libraryDb, useLive, type FileEntry } from "@/features/library";
import { useT } from "@/i18n/client";
import { deleteForever, restoreFromTrash } from "../library-actions";
import { useFileActions } from "./file-actions";
import { FileGrid, FileGridSkeleton, SelectionBar } from "./file-grid";
import { useSelection, useViewMode, ViewToggle } from "./files-screen";
import { FileViewer } from "./file-viewer";

async function loadTrash(): Promise<FileEntry[]> {
  const items = await libraryDb()
    .files.filter((f) => f.trashedAt !== null)
    .toArray();
  return items.sort((a, b) => (b.trashedAt ?? 0) - (a.trashedAt ?? 0));
}

export function TrashScreen() {
  const t = useT();
  const { data: items, loading } = useLive("trash", loadTrash, []);
  const [view, setView] = useViewMode();
  const [viewing, setViewing] = useState<number | null>(null);
  const [doomed, setDoomed] = useState<FileEntry[] | null>(null);
  const actions = useFileActions();
  const selection = useSelection(items);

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

  return (
    <div className="mx-auto max-w-7xl">
      <ScreenHeader
        title={t("trash.title")}
        sub={t("trash.sub")}
        actions={
          <>
            <ViewToggle view={view} onChange={setView} />
            {items.length ? (
              <Button variant="destructive" size="sm" onClick={() => setDoomed(items)}>
                <Trash2 aria-hidden="true" />
                {t("trash.emptyAll")}
              </Button>
            ) : null}
          </>
        }
      />

      <SelectionBar
        count={selection.selected.size}
        onClear={selection.clear}
        onSelectAll={selection.selectAll}
      >
        <Button size="sm" variant="ghost" onClick={() => void restore(selection.entries)}>
          <RotateCcw aria-hidden="true" />
          {t("trash.restore")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive"
          onClick={() => setDoomed(selection.entries)}
        >
          <Trash2 aria-hidden="true" />
          {t("trash.delete")}
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={selection.clear}
          aria-label={t("files.clearSelection")}
        >
          <X aria-hidden="true" />
        </Button>
      </SelectionBar>

      {loading ? (
        <FileGridSkeleton view={view} count={6} />
      ) : items.length === 0 ? (
        <p className="rounded-xl border border-dashed p-12 text-center text-muted-foreground">
          {t("trash.empty")}
        </p>
      ) : (
        <FileGrid
          items={items}
          view={view}
          selected={selection.selected}
          onToggle={selection.toggle}
          onOpen={setViewing}
          actions={{
            download: actions.download,
            share: actions.share,
            info: actions.info,
            extra: (entry) => (
              <>
                <DropdownMenuItem onClick={() => void restore([entry])}>
                  <RotateCcw aria-hidden="true" />
                  {t("trash.restore")}
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onClick={() => setDoomed([entry])}>
                  <Trash2 aria-hidden="true" />
                  {t("trash.delete")}
                </DropdownMenuItem>
              </>
            ),
          }}
        />
      )}

      <FileViewer
        items={items}
        index={viewing}
        onIndexChange={setViewing}
        onClose={() => setViewing(null)}
        actions={{
          onDownload: (e) => actions.download([e]),
          onShare: (e) => actions.share([e]),
          onInfo: actions.info,
        }}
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
    </div>
  );
}
