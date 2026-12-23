"use client";

import {
  BookImage,
  Download,
  ImageIcon,
  MinusCircle,
  MoreHorizontal,
  Pencil,
  Plus,
  Share2,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { EmptyState } from "@/components/app/empty-state";
import { Screen } from "@/components/app/screen";
import { ActionMenu, type Action, type MenuAnchor } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { site } from "@/config";
import {
  FileViewer,
  PhotoTimeline,
  SelectionBar,
  useEntryActions,
  useFileActions,
  useFileMenu,
  useSelection,
  useSelectionKeys,
} from "@/features/files";
import { groupByMonth, type FileEntry } from "@/features/library";
import { useT } from "@/i18n/client";
import {
  createAlbum,
  deleteAlbum,
  removeFromAlbum,
  renameAlbum,
  restoreAlbumItems,
  setAlbumCover,
  type AlbumSummary,
} from "../albums";
import { useAlbum, useAlbums } from "../use-albums";
import { AlbumCover } from "./album-cover";
import { AlbumNameDialog } from "./album-name-dialog";
import { useAlbumHref } from "./album-tools";

export function AlbumsScreen() {
  const id = useSearchParams().get("id");
  return id ? <AlbumView id={id} /> : <AlbumList />;
}

function LoadError() {
  const t = useT();
  return <EmptyState title={t("common.error", { error: t("albums.title") })} />;
}

function AlbumList() {
  const t = useT();
  const router = useRouter();
  const href = useAlbumHref();
  const { data, loading } = useAlbums();
  const [creating, setCreating] = useState(false);
  const newButton = (
    <Button
      variant="outline"
      size="icon"
      onClick={() => setCreating(true)}
      aria-label={t("albums.new")}
      title={t("albums.new")}
    >
      <Plus aria-hidden="true" className="size-5" />
    </Button>
  );

  return (
    <Screen title={t("albums.title")} actions={newButton}>
      {loading ? (
        <AlbumGridSkeleton />
      ) : data.failed ? (
        <LoadError />
      ) : data.data.length === 0 ? (
        <EmptyState
          art={<BookImage aria-hidden="true" className="size-16 text-primary" />}
          title={t("albums.empty")}
          body={t("albums.emptyBody")}
          action={
            <Button onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              {t("albums.new")}
            </Button>
          }
        />
      ) : (
        <div className="appear">
          <AlbumGrid albums={data.data} />
        </div>
      )}
      <AlbumNameDialog
        open={creating}
        onOpenChange={setCreating}
        title={t("albums.new")}
        saveLabel={t("albums.create")}
        onSave={async (name) => {
          const id = await createAlbum(name);
          router.push(href(id));
        }}
      />
    </Screen>
  );
}

const GRID = "grid grid-cols-2 gap-3 pb-6 sm:grid-cols-[repeat(auto-fill,minmax(13.5rem,1fr))] md:gap-5";

function AlbumGrid({ albums }: { albums: readonly AlbumSummary[] }) {
  const t = useT();
  const href = useAlbumHref();
  return (
    <ul className={GRID}>
      {albums.map(({ album, count, cover }) => (
        <li key={album.id}>
          <Link
            href={href(album.id)}
            className="group block overflow-hidden rounded-2xl bg-card shadow-(--shadow-card) transition-[translate,box-shadow,scale] duration-(--motion-base) ease-(--ease-ui) outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] md:hover:-translate-y-1 md:hover:shadow-(--shadow-card-hover)"
          >
            <AlbumCover cover={cover} className="aspect-square w-full rounded-none" />
            <span className="block truncate px-3 pt-3 text-[0.9375rem] font-bold">{album.name}</span>
            <span className="block px-3 pb-3 text-xs text-muted-foreground nums">
              {t("albums.count", { count })}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function AlbumGridSkeleton() {
  const t = useT();
  return (
    <div role="status" aria-label={t("app.loading")} className={GRID}>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="grid gap-2 overflow-hidden rounded-2xl bg-card shadow-(--shadow-card)">
          <Skeleton className="aspect-square w-full rounded-none" />
          <Skeleton className="mx-3 mt-1 h-4 w-24 rounded" />
          <Skeleton className="mx-3 mb-3 h-3 w-12 rounded" />
        </div>
      ))}
    </div>
  );
}

function AlbumView({ id }: { id: string }) {
  const t = useT();
  const router = useRouter();
  const href = useAlbumHref();
  const { data, loading } = useAlbum(id);
  const album = data.data.album;
  const files = data.data.files;
  const [viewing, setViewing] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [menuAt, setMenuAt] = useState<MenuAnchor | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const jumpRef = useRef<((key: string) => void) | null>(null);
  const actions = useFileActions();
  const entryActions = useEntryActions(actions);
  const selection = useSelection(files);
  const months = groupByMonth(files, site.i18n.timeZone);
  const back = () => router.push(href());

  const remove = async (entries: readonly FileEntry[]) => {
    const removed = await removeFromAlbum(
      id,
      entries.map((f) => f.id),
    );
    if (!removed.length) return;
    toast.success(t("albums.removed", { count: removed.length }), {
      duration: 8000,
      action: { label: t("albums.undo"), onClick: () => void restoreAlbumItems(removed) },
    });
  };
  // Ctrl A, Esc and Delete, as in Photos; here Delete only takes them out of the album.
  useSelectionKeys(selection, (entries) => {
    selection.clear();
    void remove(entries);
  });
  const toolsFor = (entry: FileEntry): Action[] => [
    {
      key: "cover",
      label: t("albums.cover"),
      icon: ImageIcon,
      onSelect: () => void setAlbumCover(id, entry.id).then(() => toast.success(t("albums.coverSet"))),
    },
    { key: "remove", label: t("albums.remove"), icon: MinusCircle, onSelect: () => void remove([entry]) },
    ...entryActions(entry),
  ];
  const menu = useFileMenu(toolsFor, (entry) => selection.toggle(entry.id));

  if (!album) {
    return (
      <Screen title={t("albums.title")} onBack={back}>
        {loading ? (
          <AlbumGridSkeleton />
        ) : data.failed ? (
          <LoadError />
        ) : (
          <EmptyState title={t("albums.gone")} />
        )}
      </Screen>
    );
  }

  const more: Action[] = [
    { key: "rename", label: t("albums.rename"), icon: Pencil, onSelect: () => setRenaming(true) },
    {
      key: "delete",
      label: t("albums.delete"),
      icon: Trash2,
      destructive: true,
      divide: true,
      onSelect: () => setDeleting(true),
    },
  ];
  const bulk: Action[] = [
    {
      key: "remove",
      label: t("albums.removeShort"),
      icon: MinusCircle,
      onSelect: () => {
        const chosen = selection.entries;
        selection.clear();
        void remove(chosen);
      },
    },
    {
      key: "share",
      label: t("files.share"),
      icon: Share2,
      onSelect: () => actions.share(selection.entries),
    },
    {
      key: "download",
      label: t("files.download"),
      icon: Download,
      onSelect: () => actions.download(selection.entries),
    },
  ];

  return (
    <Screen
      title={album.name}
      sub={t("albums.count", { count: files.length })}
      onBack={back}
      flush
      actions={
        <>
          {files.length ? (
            <Button
              variant="outline"
              size="icon"
              onClick={() => actions.share(files, album.name)}
              aria-label={t("albums.share")}
              title={t("albums.share")}
            >
              <Share2 aria-hidden="true" className="size-5" />
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="icon"
            onClick={() => setRenaming(true)}
            aria-label={t("albums.rename")}
            title={t("albums.rename")}
          >
            <Pencil aria-hidden="true" className="size-5" />
          </Button>
          <Button
            ref={moreRef}
            variant="outline"
            size="icon"
            onClick={() => moreRef.current && setMenuAt(moreRef.current)}
            aria-label={t("common.more")}
            title={t("common.more")}
          >
            <MoreHorizontal aria-hidden="true" className="size-5" />
          </Button>
        </>
      }
    >
      {files.length ? (
        <PhotoTimeline
          months={months}
          selection={selection}
          onOpen={(entry) => setViewing(entry.id)}
          onMenu={menu.open}
          jumpRef={jumpRef}
        />
      ) : (
        <EmptyState
          art={<BookImage aria-hidden="true" className="size-16 text-primary" />}
          title={t("albums.emptyAlbum")}
          body={t("albums.emptyAlbumBody")}
        />
      )}

      <SelectionBar selection={selection} actions={bulk} />
      {menu.menu}
      <FileViewer
        items={files}
        viewing={viewing}
        onView={setViewing}
        toolsFor={entryActions}
        onDownload={(entry) => actions.download([entry])}
      />
      {actions.dialogs}
      <ActionMenu
        open={menuAt !== null}
        anchor={menuAt}
        onClose={() => setMenuAt(null)}
        title={album.name}
        actions={more}
      />
      <AlbumNameDialog
        open={renaming}
        onOpenChange={setRenaming}
        title={t("albums.rename")}
        current={album.name}
        saveLabel={t("common.save")}
        onSave={async (name) => {
          await renameAlbum(album.id, name);
          toast.success(t("albums.renamed"));
        }}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t("albums.deleteTitle", { name: album.name })}
        body={t("albums.deleteBody")}
        confirmLabel={t("albums.delete")}
        cancelLabel={t("common.cancel")}
        destructive
        onConfirm={async () => {
          await deleteAlbum(album.id);
          toast.success(t("albums.deleted"));
          back();
        }}
      />
    </Screen>
  );
}
