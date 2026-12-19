"use client";

import { BookImage, Plus } from "lucide-react";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ROUTES } from "@/config/routes";
import { SelectionToolsContext, type SelectionTools } from "@/features/files";
import type { FileEntry } from "@/features/library";
import { useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { addToAlbum, createAlbum } from "../albums";
import { useAlbums } from "../use-albums";
import { AlbumCover } from "./album-cover";
import { AlbumNameDialog } from "./album-name-dialog";

export function useAlbumHref(): (id?: string | null) => Route {
  const locale = useLocale();
  const base = localeHref(locale, ROUTES.albums);
  return (id) => (id ? `${base}?id=${encodeURIComponent(id)}` : base) as Route;
}

/** Wrap a screen with a selection bar in this: its selection gets "Add to album". */
export function AlbumTools({ children }: { children: ReactNode }) {
  const t = useT();
  const [picking, setPicking] = useState<readonly FileEntry[] | null>(null);
  const tools: SelectionTools = (entries, clear) => {
    const allowed = entries.filter((f) => !f.vault);
    if (!allowed.length) return [];
    return [
      {
        key: "album",
        label: t("albums.addShort"),
        icon: BookImage,
        onSelect: () => {
          setPicking(allowed);
          clear();
        },
      },
    ];
  };
  return (
    <SelectionToolsContext value={tools}>
      {children}
      <AddToAlbumDialog entries={picking} onClose={() => setPicking(null)} />
    </SelectionToolsContext>
  );
}

function AddToAlbumDialog({
  entries,
  onClose,
}: {
  entries: readonly FileEntry[] | null;
  onClose: () => void;
}) {
  const t = useT();
  const router = useRouter();
  const href = useAlbumHref();
  const { data, loading } = useAlbums();
  const [naming, setNaming] = useState(false);
  const count = entries?.length ?? 0;

  const added = (albumId: string, name: string, n: number) => {
    onClose();
    const open = { label: t("albums.open"), onClick: () => router.push(href(albumId)) };
    if (n) toast.success(t("albums.added", { name }), { action: open });
    else toast(t("albums.alreadyIn", { name }), { action: open });
  };
  const pick = async (albumId: string, name: string) => {
    if (!entries) return;
    try {
      added(
        albumId,
        name,
        await addToAlbum(
          albumId,
          entries.map((f) => f.id),
        ),
      );
    } catch (error) {
      toast.error(t("common.error", { error: error instanceof Error ? error.message : String(error) }));
    }
  };

  return (
    <>
      <Dialog open={entries !== null && !naming} onOpenChange={(o) => !o && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("albums.add")}</DialogTitle>
            <DialogDescription>{t("albums.pickBody", { count })}</DialogDescription>
          </DialogHeader>
          <Button variant="outline" className="justify-start" onClick={() => setNaming(true)}>
            <Plus aria-hidden="true" />
            {t("albums.new")}
          </Button>
          {loading ? (
            <div role="status" aria-label={t("app.loading")} className="grid gap-2">
              {Array.from({ length: 3 }, (_, i) => (
                <div key={i} className="flex items-center gap-3">
                  <Skeleton className="size-12 rounded-lg" />
                  <Skeleton className="h-4 w-32 rounded" />
                </div>
              ))}
            </div>
          ) : data.data.length ? (
            <ul className="-mx-2 grid max-h-[50dvh] gap-0.5 overflow-y-auto px-2 py-1">
              {data.data.map(({ album, count: n, cover }) => (
                <li key={album.id}>
                  <button
                    type="button"
                    onClick={() => void pick(album.id, album.name)}
                    className="flex w-full items-center gap-3.5 rounded-2xl p-2 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:bg-accent"
                  >
                    <AlbumCover cover={cover} className="size-14 shrink-0 rounded-xl" />
                    <span className="min-w-0">
                      <span className="block truncate text-[0.9375rem] font-bold">{album.name}</span>
                      <span className="block text-xs text-muted-foreground nums">
                        {t("albums.count", { count: n })}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("albums.none")}</p>
          )}
        </DialogContent>
      </Dialog>
      <AlbumNameDialog
        open={naming}
        onOpenChange={setNaming}
        title={t("albums.new")}
        saveLabel={t("albums.create")}
        onSave={async (name) => {
          if (!entries) return;
          const ids = entries.map((f) => f.id);
          const id = await createAlbum(name, ids);
          added(id, name.trim(), ids.length);
        }}
      />
    </>
  );
}
