"use client";

import {
  ChevronRight,
  Download,
  Ellipsis,
  FileIcon,
  Folder,
  FolderPlus,
  FolderUp,
  LayoutGrid,
  Library,
  List,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ProgressBar } from "@/components/app/progress-ring";
import { ActionMenu, type Action, type MenuAnchor } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { formatBytes } from "@/features/library";
import { useFormatter, useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import type { Outgoing, SendProgress } from "../drop-transfer";

/** A file as the browser shows it, for a guest or the owner. */
export interface BrowserFile {
  id: string;
  name: string;
  folder: string;
  type: string;
  size: number;
  modified: number;
  createdAt: number;
  /** Who sent it, for the owner; null for the owner's own. */
  from: string | null;
  trashed: boolean;
  thumb: (() => Promise<Blob | null>) | null;
}

const childOf = (parent: string, path: string) => {
  if (parent === "") return path.split("/")[0] ?? "";
  if (!path.startsWith(`${parent}/`)) return null;
  return path.slice(parent.length + 1).split("/")[0] ?? null;
};
const join = (a: string, b: string) => (a ? `${a}/${b}` : b);
const cleanName = (name: string) => name.replace(/[/\\]/g, " ").trim().slice(0, 120);

function Thumb({ file, className }: { file: BrowserFile; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  // Screens make new file objects on each render: the picture is loaded once per file, when it scrolls near.
  const load = useEffectEvent(() => file.thumb?.() ?? Promise.resolve(null));
  const show = useEffectEvent((made: string) => setUrl(made));
  const hasThumb = file.thumb !== null;
  useEffect(() => {
    const node = ref.current;
    if (!hasThumb || !node) return;
    let made: string | null = null;
    let live = true;
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      void load().then((blob) => {
        if (!live || !blob) return;
        made = URL.createObjectURL(blob);
        show(made);
      });
    });
    seen.observe(node);
    return () => {
      live = false;
      seen.disconnect();
      if (made) URL.revokeObjectURL(made);
    };
  }, [file.id, hasThumb]);
  return (
    <span ref={ref} className={cn("grid place-items-center overflow-hidden bg-muted", className)}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- blob: URLs made in the browser; next/image can't optimise them
        <img src={url} alt="" className="size-full object-cover" />
      ) : (
        <FileIcon aria-hidden="true" className="size-5 text-muted-foreground" />
      )}
    </span>
  );
}

export function DropBrowser({
  files,
  folders,
  sending,
  onSend,
  onNewFolder,
  onDownload,
  onDelete,
  onRestore,
  onDeleteForever,
  onCopy,
  trash,
}: {
  files: readonly BrowserFile[];
  folders: readonly string[];
  sending: SendProgress | null;
  onSend: (files: Outgoing[]) => void;
  onNewFolder: (path: string) => Promise<void>;
  onDownload: (file: BrowserFile) => void;
  onDelete: (file: BrowserFile) => void;
  onRestore?: (file: BrowserFile) => void;
  onDeleteForever?: (file: BrowserFile) => void;
  /** The owner's "Copy to my library". */
  onCopy?: (files: BrowserFile[]) => void;
  /** The owner sees what was deleted, for 30 days. */
  trash?: boolean;
}) {
  const t = useT();
  const fmt = useFormatter();
  // The guest page is public: no Files code here, so its own list or grid.
  const [view, setView] = useState<"list" | "grid">("grid");
  const [at, setAt] = useState("");
  const [inTrash, setInTrash] = useState(false);
  const [menu, setMenu] = useState<{ file: BrowserFile; anchor: MenuAnchor } | null>(null);
  const [naming, setNaming] = useState(false);
  const [folderName, setFolderName] = useState("");
  const pickFiles = useRef<HTMLInputElement>(null);
  const pickFolder = useRef<HTMLInputElement>(null);

  const shown = files.filter((f) => f.trashed === inTrash);
  const here = inTrash ? shown : shown.filter((f) => f.folder === at);
  const subfolders = inTrash
    ? []
    : [
        ...new Set(
          [...folders, ...shown.map((f) => f.folder)]
            .map((p) => childOf(at, p))
            .filter((c): c is string => Boolean(c)),
        ),
      ].sort((a, b) => a.localeCompare(b));
  const crumbs = at ? at.split("/") : [];

  const send = (list: FileList | null, withPaths: boolean) => {
    const chosen = [...(list ?? [])].map((file) => {
      const relative = withPaths
        ? (file.webkitRelativePath || file.name).split("/").slice(0, -1).join("/")
        : "";
      return { file, folder: join(at, relative) };
    });
    if (pickFiles.current) pickFiles.current.value = "";
    if (pickFolder.current) pickFolder.current.value = "";
    if (chosen.length) onSend(chosen);
  };

  const actionsFor = (file: BrowserFile): Action[] =>
    file.trashed
      ? [
          ...(onRestore
            ? [
                {
                  key: "restore",
                  label: t("drops.restore"),
                  icon: RotateCcw,
                  onSelect: () => onRestore(file),
                },
              ]
            : []),
          ...(onDeleteForever
            ? [
                {
                  key: "forever",
                  label: t("drops.deleteForever"),
                  icon: Trash2,
                  destructive: true,
                  onSelect: () => onDeleteForever(file),
                },
              ]
            : []),
        ]
      : [
          { key: "download", label: t("files.download"), icon: Download, onSelect: () => onDownload(file) },
          ...(onCopy
            ? [{ key: "copy", label: t("drops.copy"), icon: Library, onSelect: () => onCopy([file]) }]
            : []),
          {
            key: "delete",
            label: t("files.trash"),
            icon: Trash2,
            destructive: true,
            divide: true,
            onSelect: () => onDelete(file),
          },
        ];

  const sub = (file: BrowserFile) =>
    [formatBytes(file.size), fmt.date(file.createdAt), file.from ?? null].filter(Boolean).join(" · ");

  return (
    <div className="grid gap-4">
      <input
        ref={pickFiles}
        type="file"
        multiple
        hidden
        onChange={(e) => send(e.currentTarget.files, false)}
      />
      <input
        ref={pickFolder}
        type="file"
        multiple
        hidden
        // A folder with everything in it; the browser gives each file its path.
        {...({ webkitdirectory: "" } as Record<string, string>)}
        onChange={(e) => send(e.currentTarget.files, true)}
      />
      <div className="flex flex-wrap items-center gap-2">
        {!inTrash ? (
          <>
            <Button onClick={() => pickFiles.current?.click()} disabled={sending !== null}>
              <Upload aria-hidden="true" />
              {t("drops.upload")}
            </Button>
            <Button variant="outline" onClick={() => pickFolder.current?.click()} disabled={sending !== null}>
              <FolderUp aria-hidden="true" />
              {t("drops.uploadFolder")}
            </Button>
            <Button variant="outline" onClick={() => setNaming(true)}>
              <FolderPlus aria-hidden="true" />
              {t("drops.newFolder")}
            </Button>
            {onCopy && here.length > 0 ? (
              <Button variant="ghost" onClick={() => onCopy(here)}>
                <Library aria-hidden="true" />
                {t("drops.copyAll", { count: here.length })}
              </Button>
            ) : null}
          </>
        ) : null}
        <span className="ms-auto flex items-center gap-2">
          {trash ? (
            <Button variant="ghost" onClick={() => setInTrash((v) => !v)} aria-pressed={inTrash}>
              <Trash2 aria-hidden="true" />
              {t(inTrash ? "drops.backToFiles" : "drops.trash")}
            </Button>
          ) : null}
          <Segmented
            label={t("files.view")}
            value={view}
            onChange={setView}
            iconOnly
            options={[
              { value: "list", label: t("files.view.list"), icon: List },
              { value: "grid", label: t("files.view.grid"), icon: LayoutGrid },
            ]}
          />
        </span>
      </div>

      {sending ? (
        <div className="grid gap-1.5 rounded-(--card-radius) bg-muted/60 p-3" aria-live="polite">
          <p className="text-[0.9375rem] md:text-sm">
            {t("drops.sending", { sent: sending.sent, count: sending.files })}
          </p>
          <ProgressBar
            value={sending.total ? sending.done / sending.total : 0}
            label={t("drops.sendingLabel")}
          />
        </div>
      ) : null}

      {!inTrash && crumbs.length ? (
        <nav aria-label={t("drops.where")} className="flex flex-wrap items-center gap-1 text-sm">
          <button
            type="button"
            className="rounded px-1 font-semibold text-primary hover:underline"
            onClick={() => setAt("")}
          >
            {t("drops.top")}
          </button>
          {crumbs.map((part, i) => (
            <span key={`${part}-${String(i)}`} className="flex items-center gap-1">
              <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
              <button
                type="button"
                className="rounded px-1 font-semibold text-primary hover:underline aria-[current=page]:text-foreground aria-[current=page]:no-underline"
                aria-current={i === crumbs.length - 1 ? "page" : undefined}
                onClick={() => setAt(crumbs.slice(0, i + 1).join("/"))}
              >
                {part}
              </button>
            </span>
          ))}
        </nav>
      ) : null}

      {subfolders.length === 0 && here.length === 0 ? (
        <p className="py-10 text-center text-[0.9375rem] text-muted-foreground md:text-sm">
          {t(inTrash ? "drops.trashEmpty" : "drops.empty")}
        </p>
      ) : (
        <ul
          className={cn(
            view === "grid"
              ? "grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6"
              : "grid divide-y divide-border rounded-(--card-radius) bg-card",
          )}
        >
          {subfolders.map((name) => (
            <li key={`folder:${name}`}>
              <button
                type="button"
                onClick={() => setAt(join(at, name))}
                className={cn(
                  "flex w-full items-center gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  view === "grid"
                    ? "aspect-square flex-col justify-center rounded-xl bg-muted/60 p-2"
                    : "min-h-14 px-3",
                )}
              >
                <Folder aria-hidden="true" className="size-6 shrink-0 text-primary" />
                <span
                  className={cn(
                    "min-w-0 truncate text-[0.9375rem] font-semibold md:text-sm",
                    view === "grid" && "w-full text-center",
                  )}
                >
                  {name}
                </span>
              </button>
            </li>
          ))}
          {here.map((file) => (
            <li
              key={file.id}
              className={cn("relative", view === "list" && "flex min-h-14 items-center gap-3 px-3")}
            >
              {view === "grid" ? (
                <>
                  <button
                    type="button"
                    onClick={() => (file.trashed ? undefined : onDownload(file))}
                    aria-label={`${t("files.download")}: ${file.name}`}
                    className="block w-full rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Thumb file={file} className="aspect-square w-full rounded-xl" />
                  </button>
                  <p className="mt-1 truncate text-xs">{file.name}</p>
                </>
              ) : (
                <>
                  <Thumb file={file} className="size-10 shrink-0 rounded-lg" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.9375rem] font-medium md:text-sm">
                      {file.name}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground nums">{sub(file)}</span>
                  </span>
                </>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                className={cn(view === "grid" && "absolute top-1 right-1 bg-background/85")}
                aria-label={`${t("common.more")}: ${file.name}`}
                onClick={(e) => setMenu({ file, anchor: e.currentTarget })}
              >
                <Ellipsis aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <ActionMenu
        open={menu !== null}
        anchor={menu?.anchor ?? null}
        onClose={() => setMenu(null)}
        title={menu?.file.name ?? ""}
        actions={
          menu
            ? actionsFor(menu.file).map((a) => ({
                ...a,
                onSelect: () => {
                  setMenu(null);
                  a.onSelect();
                },
              }))
            : []
        }
      />

      <Dialog open={naming} onOpenChange={setNaming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("drops.newFolder")}</DialogTitle>
          </DialogHeader>
          <form
            id="drop-new-folder"
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const name = cleanName(folderName);
              if (!name) return;
              void onNewFolder(join(at, name)).then(() => {
                setNaming(false);
                setFolderName("");
                setAt(join(at, name));
              });
            }}
          >
            <Label htmlFor="drop-folder-name">{t("drops.folderName")}</Label>
            <Input
              id="drop-folder-name"
              value={folderName}
              onChange={(e) => setFolderName(e.currentTarget.value)}
              maxLength={120}
            />
          </form>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNaming(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" form="drop-new-folder" disabled={!cleanName(folderName)}>
              {t("drops.create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
