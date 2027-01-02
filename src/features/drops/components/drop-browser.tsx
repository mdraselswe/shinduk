"use client";

import {
  ChevronRight,
  Download,
  Ellipsis,
  FileIcon,
  FileText,
  Film,
  Folder,
  FolderArchive,
  FolderPlus,
  FolderUp,
  LayoutGrid,
  Library,
  List,
  Music,
  RotateCcw,
  Trash2,
  Upload,
  UserRound,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/app/confirm-dialog";
import { ProgressBar } from "@/components/app/progress-ring";
import { ActionMenu, type Action, type MenuAnchor } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { formatBytes, previewMode } from "@/features/library";
import { useFormatter, useT } from "@/i18n/client";
import { openFilePicker } from "@/lib/file-picker";
import { cn } from "@/lib/utils";
import { uniqueNames, zipSize, zipStream } from "@/lib/zip-write";
import { cleanPath, joinPath } from "../drop-link";
import type { Outgoing, SendProgress } from "../drop-transfer";
import { saveStream } from "../save-blob";
import { THUMBS_AT_ONCE } from "../thumb-loader";
import { DropViewer } from "./drop-viewer";

/** A file as the browser shows it, for a guest, the owner or a public link. */
export interface BrowserFile {
  id: string;
  name: string;
  folder: string;
  type: string;
  size: number;
  modified: number;
  createdAt: number;
  /** The sender's id. */
  who: string;
  /** Who sent it, for the owner; null for guests and public links. */
  from: string | null;
  trashed: boolean;
  /** Its small picture. `ahead`: the files shown after it, whose pictures are wanted next. */
  thumb: ((ahead: readonly string[]) => Promise<Blob | null>) | null;
}

export interface BrowserFolder {
  path: string;
  who: string;
}

/** Files left on a computer by the system, not by the person. */
const JUNK = /^(\.DS_Store|Thumbs\.db|desktop\.ini|\._.*)$/i;

const childOf = (parent: string, path: string) => {
  if (parent === "") return path.split("/")[0] ?? "";
  if (!path.startsWith(`${parent}/`)) return null;
  return path.slice(parent.length + 1).split("/")[0] ?? null;
};
const inside = (folder: string, path: string) => path === folder || path.startsWith(`${folder}/`);
const cleanName = (name: string) => name.replace(/[/\\]/g, " ").trim().slice(0, 120);

function KindIcon({ file, className }: { file: BrowserFile; className: string }) {
  const mode = previewMode(file.name, file.type);
  const Icon =
    mode === "video"
      ? Film
      : mode === "audio"
        ? Music
        : mode === "pdf" || mode === "text"
          ? FileText
          : FileIcon;
  return <Icon aria-hidden="true" className={className} />;
}

/** The next files with a picture after the one at `index`. */
const picturesAfter = (list: readonly BrowserFile[], index: number): string[] => {
  const ids: string[] = [];
  for (let i = index + 1; i < list.length && ids.length < THUMBS_AT_ONCE; i += 1) {
    const file = list[i];
    if (file?.thumb) ids.push(file.id);
  }
  return ids;
};

function Thumb({
  file,
  ahead,
  className,
}: {
  file: BrowserFile;
  ahead: () => readonly string[];
  className?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  // Screens make new file objects on each render: the picture is loaded once per file, when it scrolls near.
  const load = useEffectEvent(() => file.thumb?.(ahead()) ?? Promise.resolve(null));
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
        <KindIcon file={file} className="size-5 text-muted-foreground" />
      )}
    </span>
  );
}

type Menu =
  | { kind: "file"; file: BrowserFile; anchor: MenuAnchor }
  | { kind: "folder"; path: string; anchor: MenuAnchor };

export function DropBrowser({
  files,
  folders,
  people,
  zipName,
  sending,
  left = 0,
  onStop,
  onResend,
  onGiveUp,
  load,
  open,
  onSend,
  onNewFolder,
  onDelete,
  onDeleteFolder,
  onRestore,
  onDeleteForever,
  onCopy,
  confirmDelete,
  trash,
}: {
  files: readonly BrowserFile[];
  folders: readonly BrowserFolder[];
  /** The owner's: who can send, to see each one's files apart. */
  people?: readonly { id: string; name: string }[];
  /** What "Download all" is saved as. */
  zipName: string;
  sending: SendProgress | null;
  /** Files of the last upload that did not arrive. */
  left?: number;
  onStop?: () => void;
  onResend?: () => void;
  onGiveUp?: () => void;
  load: (file: BrowserFile, signal?: AbortSignal) => Promise<Blob>;
  /** The same file piece by piece, to save a big one without holding it in memory. */
  open: (file: BrowserFile) => ReadableStream<Uint8Array>;
  /** Absent: view only. */
  onSend?: (files: Outgoing[]) => void;
  onNewFolder?: (path: string) => Promise<void>;
  onDelete?: (file: BrowserFile) => void;
  /** A folder with the files in it; `who` narrows its records to one sender. */
  onDeleteFolder?: (path: string, files: BrowserFile[], who: string | null) => void;
  onRestore?: (file: BrowserFile) => void;
  onDeleteForever?: (file: BrowserFile) => void;
  /** The owner's "Copy to my library". */
  onCopy?: (files: BrowserFile[]) => void;
  /** A guest can't take a delete back: ask first. */
  confirmDelete?: boolean;
  /** The owner sees what was deleted, for 30 days. */
  trash?: boolean;
}) {
  const t = useT();
  const fmt = useFormatter();
  const confirm = useConfirm();
  // The guest page is public: no Files code here, so its own list or grid.
  const [view, setView] = useState<"list" | "grid">("grid");
  const [grouping, setGrouping] = useState<"all" | "people">("all");
  const [person, setPerson] = useState<string | null>(null);
  const [at, setAt] = useState("");
  const [inTrash, setInTrash] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [naming, setNaming] = useState(false);
  const [folderName, setFolderName] = useState("");
  const pickFiles = useRef<HTMLInputElement>(null);
  const pickFolder = useRef<HTMLInputElement>(null);

  // Leaving the page now would lose the rest of the upload.
  const busy = sending !== null;
  useEffect(() => {
    if (!busy) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }, [busy]);

  const byPeople = people !== undefined && grouping === "people" && !inTrash;
  const choosingPerson = byPeople && person === null;
  const mine = <T extends { who: string }>(list: readonly T[]) =>
    byPeople && person !== null ? list.filter((x) => x.who === person) : list;
  const shown = mine(files.filter((f) => f.trashed === inTrash));
  const here = inTrash ? shown : choosingPerson ? [] : shown.filter((f) => f.folder === at);
  const subfolders =
    inTrash || choosingPerson
      ? []
      : [
          ...new Set(
            [...mine(folders).map((f) => f.path), ...shown.map((f) => f.folder)]
              .map((p) => childOf(at, cleanPath(p)))
              .filter((c): c is string => Boolean(c)),
          ),
        ].sort((a, b) => a.localeCompare(b));
  const crumbs = at ? at.split("/") : [];
  const under = (path: string) => shown.filter((f) => inside(path, f.folder));
  const everything = inTrash || choosingPerson ? [] : at ? under(at) : [...shown];
  const personName = people?.find((p) => p.id === person)?.name ?? "";
  // In "by person", uploads go in as the owner: offered only where they will show.
  const canAdd = !inTrash && (!byPeople || person === "owner");

  const send = (list: FileList | null, withPaths: boolean) => {
    const chosen = [...(list ?? [])]
      .filter((file) => !JUNK.test(file.name))
      .map((file) => {
        const relative = withPaths
          ? (file.webkitRelativePath || file.name).split("/").slice(0, -1).join("/")
          : "";
        return { file, folder: joinPath(at, relative) };
      });
    if (pickFiles.current) pickFiles.current.value = "";
    if (pickFolder.current) pickFolder.current.value = "";
    if (chosen.length) onSend?.(chosen);
  };

  const download = (file: BrowserFile) => {
    const id = toast.loading(t("files.downloading", { name: file.name }));
    void saveStream(() => open(file), file)
      .then((saved) =>
        saved ? toast.success(t("files.downloaded", { name: file.name }), { id }) : toast.dismiss(id),
      )
      .catch(() => toast.error(t("files.downloadFailed"), { id }));
  };

  /** Many files as one ZIP, with their folders (from the one open). */
  const downloadAll = (list: readonly BrowserFile[], base: string, name: string) => {
    const id = toast.loading(t("drops.zipping", { count: list.length }));
    const names = uniqueNames(
      list.map((f) => joinPath(base ? f.folder.slice(base.length) : f.folder, f.name)),
    );
    const items = list.map((file, i) => ({
      name: names[i] ?? file.name,
      size: file.size,
      modifiedAt: file.modified,
      open: () => open(file),
    }));
    const zip = { name: `${name}.zip`, size: zipSize(items), type: "application/zip" };
    void saveStream(() => zipStream(items), zip)
      .then((saved) =>
        saved ? toast.success(t("files.downloaded", { name: zip.name }), { id }) : toast.dismiss(id),
      )
      .catch(() => toast.error(t("files.downloadFailed"), { id }));
  };

  const remove = (file: BrowserFile) => {
    if (!confirmDelete) return onDelete?.(file);
    confirm.ask({
      title: t("drops.deleteTitle", { name: file.name }),
      body: t("drops.deleteBody"),
      confirmLabel: t("common.delete"),
      destructive: true,
      onConfirm: () => onDelete?.(file),
    });
  };

  const fileActions = (file: BrowserFile): Action[] =>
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
                  onSelect: () =>
                    confirm.ask({
                      title: t("drops.foreverTitle", { name: file.name }),
                      body: t("drops.foreverBody"),
                      confirmLabel: t("drops.deleteForever"),
                      destructive: true,
                      onConfirm: () => onDeleteForever(file),
                    }),
                },
              ]
            : []),
        ]
      : [
          { key: "download", label: t("files.download"), icon: Download, onSelect: () => download(file) },
          ...(onCopy
            ? [{ key: "copy", label: t("drops.copy"), icon: Library, onSelect: () => onCopy([file]) }]
            : []),
          ...(onDelete
            ? [
                {
                  key: "delete",
                  label: onRestore ? t("files.trash") : t("common.delete"),
                  icon: Trash2,
                  destructive: true,
                  divide: true,
                  onSelect: () => remove(file),
                },
              ]
            : []),
        ];

  const folderActions = (path: string): Action[] => {
    const full = joinPath(at, path);
    const list = under(full);
    return [
      ...(list.length
        ? [
            {
              key: "download",
              label: t("drops.downloadFolder"),
              icon: FolderArchive,
              onSelect: () => downloadAll(list, full, path),
            },
          ]
        : []),
      ...(onCopy && list.length
        ? [{ key: "copy", label: t("drops.copy"), icon: Library, onSelect: () => onCopy(list) }]
        : []),
      ...(onDeleteFolder
        ? [
            {
              key: "delete",
              label: t("drops.deleteFolder"),
              icon: Trash2,
              destructive: true,
              divide: true,
              onSelect: () =>
                confirm.ask({
                  title: t("drops.deleteTitle", { name: path }),
                  body: onRestore
                    ? t("drops.deleteFolderTrash", { count: list.length })
                    : t("drops.deleteFolderBody", { count: list.length }),
                  confirmLabel: t("common.delete"),
                  destructive: true,
                  onConfirm: () => onDeleteFolder(full, list, byPeople ? person : null),
                }),
            },
          ]
        : []),
    ];
  };

  const sub = (file: BrowserFile) =>
    [formatBytes(file.size), fmt.date(file.createdAt), file.from ?? null].filter(Boolean).join(" · ");
  const menuActions = menu ? (menu.kind === "file" ? fileActions(menu.file) : folderActions(menu.path)) : [];
  const goTo = (path: string) => setAt(path);
  const folderTile = cn(
    "flex w-full items-center gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
    view === "grid" ? "aspect-square flex-col justify-center rounded-xl bg-muted/60 p-2" : "min-h-14 px-3",
  );
  const tileName = cn(
    "min-w-0 truncate text-[0.9375rem] font-semibold md:text-sm",
    view === "grid" && "w-full text-center",
  );
  const senders = people
    ?.map((p) => ({ ...p, count: files.filter((f) => !f.trashed && f.who === p.id).length }))
    .filter((p) => p.count > 0 || folders.some((f) => f.who === p.id));
  const pick = (input: HTMLInputElement | null) =>
    openFilePicker(input, {
      empty: () => toast.warning(t("upload.pickEmpty"), { duration: Infinity, closeButton: true }),
    });
  const empty = choosingPerson ? !senders?.length : subfolders.length === 0 && here.length === 0;

  return (
    <div className="grid gap-4">
      {onSend ? (
        <>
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
        </>
      ) : null}
      {people ? (
        <Segmented
          label={t("drops.show")}
          value={grouping}
          onChange={(next) => {
            setGrouping(next);
            setPerson(null);
            setAt("");
            setInTrash(false);
          }}
          options={[
            { value: "all", label: t("drops.together") },
            { value: "people", label: t("drops.byPerson") },
          ]}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {canAdd && onSend ? (
          <>
            <Button onClick={() => pick(pickFiles.current)} disabled={busy}>
              <Upload aria-hidden="true" />
              {t("drops.upload")}
            </Button>
            <Button variant="outline" onClick={() => pick(pickFolder.current)} disabled={busy}>
              <FolderUp aria-hidden="true" />
              {t("drops.uploadFolder")}
            </Button>
          </>
        ) : null}
        {canAdd && onNewFolder ? (
          <Button variant="outline" onClick={() => setNaming(true)}>
            <FolderPlus aria-hidden="true" />
            {t("drops.newFolder")}
          </Button>
        ) : null}
        {everything.length > 1 ? (
          <Button variant="ghost" onClick={() => downloadAll(everything, at, crumbs.at(-1) ?? zipName)}>
            <FolderArchive aria-hidden="true" />
            {t("drops.downloadAll", { count: everything.length })}
          </Button>
        ) : null}
        {onCopy && everything.length > 0 ? (
          <Button variant="ghost" onClick={() => onCopy(everything)}>
            <Library aria-hidden="true" />
            {t("drops.copyAll", { count: everything.length })}
          </Button>
        ) : null}
        <span className="ms-auto flex items-center gap-2">
          {trash ? (
            <Button
              variant="ghost"
              onClick={() => {
                setInTrash((v) => !v);
                setViewing(null);
              }}
              aria-pressed={inTrash}
            >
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
          {onStop ? (
            <Button variant="ghost" size="sm" className="justify-self-start" onClick={onStop}>
              {t("drops.stop")}
            </Button>
          ) : null}
        </div>
      ) : left > 0 ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 rounded-(--card-radius) bg-muted/60 p-3"
        >
          <p className="me-auto text-[0.9375rem] md:text-sm">{t("drops.left", { count: left })}</p>
          <Button variant="ghost" size="sm" onClick={onGiveUp}>
            {t("drops.giveUp")}
          </Button>
          <Button size="sm" onClick={onResend}>
            {t("drops.resend")}
          </Button>
        </div>
      ) : null}

      {!inTrash && (crumbs.length > 0 || (byPeople && person !== null)) ? (
        <nav aria-label={t("drops.where")} className="flex flex-wrap items-center gap-1 text-sm">
          <button
            type="button"
            className="rounded px-1 font-semibold text-primary hover:underline"
            onClick={() => {
              setPerson(null);
              setAt("");
            }}
          >
            {byPeople ? t("drops.byPerson") : t("drops.top")}
          </button>
          {byPeople && person !== null ? (
            <span className="flex items-center gap-1">
              <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
              <button
                type="button"
                className="rounded px-1 font-semibold text-primary hover:underline aria-[current=page]:text-foreground aria-[current=page]:no-underline"
                aria-current={crumbs.length === 0 ? "page" : undefined}
                onClick={() => setAt("")}
              >
                {personName}
              </button>
            </span>
          ) : null}
          {crumbs.map((part, i) => (
            <span key={`${part}-${String(i)}`} className="flex items-center gap-1">
              <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
              <button
                type="button"
                className="rounded px-1 font-semibold text-primary hover:underline aria-[current=page]:text-foreground aria-[current=page]:no-underline"
                aria-current={i === crumbs.length - 1 ? "page" : undefined}
                onClick={() => goTo(crumbs.slice(0, i + 1).join("/"))}
              >
                {part}
              </button>
            </span>
          ))}
        </nav>
      ) : null}

      {empty ? (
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
          {choosingPerson
            ? senders?.map((p) => (
                <li key={`person:${p.id}`}>
                  <button type="button" onClick={() => setPerson(p.id)} className={folderTile}>
                    <UserRound aria-hidden="true" className="size-6 shrink-0 text-primary" />
                    <span className={cn("min-w-0", view === "grid" && "w-full text-center")}>
                      <span className={cn("block", tileName)}>{p.name}</span>
                      <span className="block text-xs text-muted-foreground nums">
                        {t("drops.files", { count: p.count })}
                      </span>
                    </span>
                  </button>
                </li>
              ))
            : null}
          {subfolders.map((name) => (
            <li
              key={`folder:${name}`}
              className={cn("relative", view === "list" && "flex items-center pe-3")}
            >
              <button type="button" onClick={() => goTo(joinPath(at, name))} className={folderTile}>
                <Folder aria-hidden="true" className="size-6 shrink-0 text-primary" />
                <span className={tileName}>{name}</span>
              </button>
              {folderActions(name).length ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className={cn(view === "grid" && "absolute top-1 right-1 bg-background/85")}
                  aria-label={`${t("common.more")}: ${name}`}
                  onClick={(e) => setMenu({ kind: "folder", path: name, anchor: e.currentTarget })}
                >
                  <Ellipsis aria-hidden="true" />
                </Button>
              ) : null}
            </li>
          ))}
          {here.map((file, index) => (
            <li
              key={file.id}
              className={cn("relative min-w-0", view === "list" && "flex min-h-14 items-center gap-3 px-3")}
            >
              <button
                type="button"
                onClick={() => setViewing(file.id)}
                className={cn(
                  "min-w-0 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  view === "grid" ? "block w-full" : "flex flex-1 items-center gap-3 self-stretch",
                )}
              >
                {view === "grid" ? (
                  <>
                    <Thumb
                      file={file}
                      ahead={() => picturesAfter(here, index)}
                      className="aspect-square w-full rounded-xl"
                    />
                    <span className="mt-1 block truncate text-xs">{file.name}</span>
                    {file.from ? (
                      <span className="block truncate text-xs text-muted-foreground">{file.from}</span>
                    ) : null}
                  </>
                ) : (
                  <>
                    <Thumb
                      file={file}
                      ahead={() => picturesAfter(here, index)}
                      className="size-10 shrink-0 rounded-lg"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.9375rem] font-medium md:text-sm">
                        {file.name}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground nums">{sub(file)}</span>
                    </span>
                  </>
                )}
              </button>
              <Button
                variant="ghost"
                size="icon-sm"
                className={cn(view === "grid" && "absolute top-1 right-1 bg-background/85")}
                aria-label={`${t("common.more")}: ${file.name}`}
                onClick={(e) => setMenu({ kind: "file", file, anchor: e.currentTarget })}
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
        title={menu ? (menu.kind === "file" ? menu.file.name : menu.path) : ""}
        actions={menuActions.map((a) => ({
          ...a,
          onSelect: () => {
            setMenu(null);
            a.onSelect();
          },
        }))}
      />
      {confirm.dialog}
      <DropViewer
        files={here}
        viewing={viewing}
        onView={setViewing}
        load={(file, signal) => load(file, signal)}
        onDownload={download}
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
              const path = joinPath(at, name);
              void onNewFolder?.(path).then(() => {
                setNaming(false);
                setFolderName("");
                setAt(path);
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
