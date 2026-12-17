"use client";

import {
  ChevronRight,
  CloudUpload,
  Download,
  FolderDown,
  LayoutGrid,
  List,
  Search,
  Share2,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/app/empty-state";
import { ScreenHeader } from "@/components/app/screen-header";
import { EmptyBox } from "@/components/illustrations/empty-box";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ROUTES } from "@/config/routes";
import {
  FILE_KINDS,
  libraryDb,
  listFolder,
  useLive,
  type FileEntry,
  type FileKind,
  type Source,
} from "@/features/library";
import { useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { readStorage, writeStorage } from "@/lib/storage";
import { useNow } from "@/hooks/use-relative-time";
import { cn } from "@/lib/utils";
import type { Route } from "next";
import { AGE_FILTERS, matchesFilters, SIZE_FILTERS, type AgeFilter, type SizeFilter } from "../filters";
import { setFavorite } from "../library-actions";
import { useFileActions } from "./file-actions";
import { FileGrid, FileGridSkeleton, FolderTiles, SelectionBar, type ViewMode } from "./file-grid";
import { FileViewer } from "./file-viewer";

type SortKey = "name" | "date" | "size";
const PAGE = 120;
const VIEW_KEY = "shinduk.view";

export function sortFiles(items: readonly FileEntry[], key: SortKey): FileEntry[] {
  const copy = [...items];
  if (key === "name")
    copy.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  else if (key === "size") copy.sort((a, b) => b.size - a.size);
  else copy.sort((a, b) => b.date - a.date);
  return copy;
}

export function useSelection(all: readonly FileEntry[]) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const live = new Set([...selected].filter((id) => all.some((f) => f.id === id)));
  return {
    selected: live,
    entries: all.filter((f) => live.has(f.id)),
    toggle: (id: string) =>
      setSelected((s) => {
        const next = new Set(s);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    clear: () => setSelected(new Set()),
    selectAll: () => setSelected(new Set(all.map((f) => f.id))),
  };
}

export function useViewMode(): [ViewMode, (v: ViewMode) => void] {
  const [view, setView] = useState<ViewMode>(() =>
    typeof window === "undefined"
      ? "grid"
      : readStorage<ViewMode>(VIEW_KEY, "grid") === "list"
        ? "list"
        : "grid",
  );
  return [
    view,
    (v) => {
      setView(v);
      writeStorage(VIEW_KEY, v);
    },
  ];
}

export function ViewToggle({ view, onChange }: { view: ViewMode; onChange: (v: ViewMode) => void }) {
  const t = useT();
  return (
    <div className="flex rounded-(--control-radius) border p-0.5">
      {(["grid", "list"] as const).map((v) => {
        const Icon = v === "grid" ? LayoutGrid : List;
        return (
          <Button
            key={v}
            variant={view === v ? "secondary" : "ghost"}
            size="icon-sm"
            aria-pressed={view === v}
            aria-label={t(`files.view.${v}`)}
            onClick={() => onChange(v)}
          >
            <Icon aria-hidden="true" />
          </Button>
        );
      })}
    </div>
  );
}

async function loadAll(): Promise<{ files: FileEntry[]; sources: Source[] }> {
  const db = libraryDb();
  const [files, sources] = await Promise.all([
    db.files.filter((f) => !f.trashedAt && !f.vault).toArray(),
    db.sources.filter((s) => s.kind !== "vault").toArray(),
  ]);
  return { files, sources };
}

export function FilesScreen() {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const params = useSearchParams();
  const sourceId = params.get("source") ?? "";
  const path = params.get("path") ?? "";
  const { data, loading } = useLive(
    "files-screen",
    loadAll,
    { files: [], sources: [] },
    {
      tables: ["files", "sources"],
      throttleMs: 800,
    },
  );
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<FileKind | "all" | "favorites">("all");
  const [sort, setSort] = useState<SortKey>("name");
  const [age, setAge] = useState<AgeFilter>("any");
  const [size, setSize] = useState<SizeFilter>("any");
  const [view, setView] = useViewMode();
  const [limit, setLimit] = useState(PAGE);
  const [viewing, setViewing] = useState<number | null>(null);
  const actions = useFileActions();

  const go = (next: { source?: string; path?: string }) => {
    const search = new URLSearchParams();
    if (next.source) search.set("source", next.source);
    if (next.path) search.set("path", next.path);
    const qs = search.toString();
    setLimit(PAGE);
    router.push(`${localeHref(locale, ROUTES.files)}${qs ? `?${qs}` : ""}` as Route);
  };

  const source = data.sources.find((s) => s.id === sourceId);
  const filtering = age !== "any" || size !== "any";
  const searching = query.trim().length > 0 || filtering;
  const q = query.trim().toLowerCase();
  const now = useNow();
  const pool = data.files.filter(
    (f) =>
      (kind === "all" || (kind === "favorites" ? f.favorite : f.kind === kind)) &&
      (!q || f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)) &&
      (!filtering || matchesFilters(f, { age, size }, now)),
  );

  let folders: ReturnType<typeof listFolder>["folders"] = [];
  let files: FileEntry[];
  if (searching || kind !== "all") {
    files = pool.filter((f) => !source || f.sourceId === source.id);
  } else if (source) {
    const listing = listFolder(
      pool.filter((f) => f.sourceId === source.id),
      path,
    );
    folders = listing.folders;
    files = listing.files;
  } else {
    files = [];
  }
  files = sortFiles(files, sort);
  const shown = files.slice(0, limit);
  const selection = useSelection(shown);

  const crumbs = path ? path.split("/") : [];
  const showSources = !source && !searching && kind === "all";

  const rowActions = {
    download: actions.download,
    share: actions.share,
    info: actions.info,
    trash: actions.trash,
    favorite: (e: FileEntry) => void setFavorite([e.id], !e.favorite),
  };

  return (
    <div className="mx-auto max-w-7xl">
      <ScreenHeader
        title={t("files.title")}
        actions={
          <ButtonLink href={localeHref(locale, ROUTES.upload)} size="sm">
            <CloudUpload aria-hidden="true" />
            {t("app.upload")}
          </ButtonLink>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(PAGE);
            }}
            placeholder={t("files.searchPlaceholder")}
            aria-label={t("files.searchPlaceholder")}
            className="pl-9"
          />
        </div>
        <Select
          items={{ name: t("files.sort.name"), date: t("files.sort.date"), size: t("files.sort.size") }}
          value={sort}
          onValueChange={(v) => setSort(v as SortKey)}
        >
          <SelectTrigger aria-label={t("files.sort")} className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(["name", "date", "size"] as const).map((k) => (
              <SelectItem key={k} value={k}>
                {t(`files.sort.${k}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          items={Object.fromEntries(AGE_FILTERS.map((a) => [a, t(`files.age.${a}`)]))}
          value={age}
          onValueChange={(v) => {
            setAge(v as AgeFilter);
            setLimit(PAGE);
          }}
        >
          <SelectTrigger aria-label={t("files.age")} className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {AGE_FILTERS.map((a) => (
              <SelectItem key={a} value={a}>
                {t(`files.age.${a}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          items={Object.fromEntries(SIZE_FILTERS.map((a) => [a, t(`files.size.${a}`)]))}
          value={size}
          onValueChange={(v) => {
            setSize(v as SizeFilter);
            setLimit(PAGE);
          }}
        >
          <SelectTrigger aria-label={t("files.size")} className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SIZE_FILTERS.map((a) => (
              <SelectItem key={a} value={a}>
                {t(`files.size.${a}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ViewToggle view={view} onChange={setView} />
      </div>

      <div
        role="group"
        aria-label={t("files.filter")}
        className="-mx-4 mb-5 flex [scrollbar-width:none] gap-2 overflow-x-auto px-4 pb-1"
      >
        {(["all", "favorites", ...FILE_KINDS] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={kind === k}
            onClick={() => {
              setKind(k);
              setLimit(PAGE);
            }}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors duration-(--motion-fast)",
              kind === k ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
            )}
          >
            {k === "favorites" ? <Star aria-hidden="true" className="size-3.5" /> : null}
            {k === "all"
              ? t("files.kind.all")
              : k === "favorites"
                ? t("files.favorites")
                : t(`files.kind.${k}`)}
          </button>
        ))}
      </div>

      {!showSources ? (
        <nav aria-label={t("files.breadcrumb")} className="mb-4 flex flex-wrap items-center gap-1 text-sm">
          <button
            type="button"
            className="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => go({})}
          >
            {t("files.root")}
          </button>
          {source ? (
            <>
              <ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" />
              <button
                type="button"
                className={cn(
                  "rounded px-1.5 py-0.5 hover:bg-muted",
                  crumbs.length ? "text-muted-foreground" : "font-medium",
                )}
                onClick={() => go({ source: source.id })}
                aria-current={crumbs.length ? undefined : "page"}
              >
                {source.label}
              </button>
            </>
          ) : null}
          {crumbs.map((c, i) => {
            const last = i === crumbs.length - 1;
            return (
              <span key={`${c}-${String(i)}`} className="contents">
                <ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" />
                <button
                  type="button"
                  className={cn(
                    "max-w-48 truncate rounded px-1.5 py-0.5 hover:bg-muted",
                    last ? "font-medium" : "text-muted-foreground",
                  )}
                  onClick={() => go({ source: sourceId, path: crumbs.slice(0, i + 1).join("/") })}
                  aria-current={last ? "page" : undefined}
                >
                  {c}
                </button>
              </span>
            );
          })}
          {searching || kind !== "all" ? (
            <span className="ml-2 text-muted-foreground">· {t("files.items", { count: files.length })}</span>
          ) : null}
          {source && !searching && kind === "all" ? (
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              onClick={() => {
                const prefix = path ? `${path}/` : "";
                const inside = data.files.filter(
                  (f) => f.sourceId === source.id && f.path.startsWith(prefix),
                );
                if (inside.length === 0) return;
                const folder = crumbs[crumbs.length - 1] ?? source.label;
                void actions.downloadZip(
                  inside,
                  `${folder}.zip`,
                  inside.map((f) => `${folder}/${f.path.slice(prefix.length)}`),
                );
              }}
            >
              <FolderDown aria-hidden="true" />
              {t("files.downloadFolder")}
            </Button>
          ) : null}
        </nav>
      ) : null}

      <SelectionBar
        count={selection.selected.size}
        onClear={selection.clear}
        onSelectAll={selection.selectAll}
      >
        <Button size="sm" variant="ghost" onClick={() => actions.download(selection.entries)}>
          <Download aria-hidden="true" />
          <span className="max-sm:sr-only">{t("files.download")}</span>
        </Button>
        <Button size="sm" variant="ghost" onClick={() => actions.share(selection.entries)}>
          <Share2 aria-hidden="true" />
          <span className="max-sm:sr-only">{t("files.share")}</span>
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            void setFavorite(
              selection.entries.map((e) => e.id),
              true,
            )
          }
        >
          <Star aria-hidden="true" />
          <span className="max-sm:sr-only">{t("files.favorite")}</span>
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive"
          onClick={() => {
            actions.trash(selection.entries);
            selection.clear();
          }}
        >
          <Trash2 aria-hidden="true" />
          <span className="max-sm:sr-only">{t("files.trash")}</span>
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
        <FileGridSkeleton view={view} />
      ) : data.files.length === 0 ? (
        <EmptyState
          art={<EmptyBox className="text-muted-foreground" />}
          title={t("overview.emptyTitle")}
          body={t("files.emptyLibrary")}
          action={
            <ButtonLink href={localeHref(locale, ROUTES.upload)}>
              <CloudUpload aria-hidden="true" />
              {t("overview.addFolder")}
            </ButtonLink>
          }
        />
      ) : showSources ? (
        <FolderTiles
          view={view}
          folders={data.sources.map((s) => {
            const own = data.files.filter((f) => f.sourceId === s.id);
            return {
              path: s.id,
              name: s.label,
              fileCount: own.length,
              totalSize: own.reduce((n, f) => n + f.size, 0),
              latest: own.reduce((n, f) => Math.max(n, f.modifiedAt), 0),
            };
          })}
          onOpen={(id) => go({ source: id })}
        />
      ) : (
        <>
          <FolderTiles view={view} folders={folders} onOpen={(p) => go({ source: sourceId, path: p })} />
          {shown.length ? (
            <FileGrid
              items={shown}
              view={view}
              selected={selection.selected}
              onToggle={selection.toggle}
              onOpen={setViewing}
              actions={rowActions}
              showPath={searching || kind !== "all"}
            />
          ) : folders.length === 0 ? (
            <p className="py-12 text-center text-muted-foreground">
              {searching ? t("files.noResults", { query }) : t("files.empty")}
            </p>
          ) : null}
          {files.length > shown.length ? (
            <div className="mt-6 grid justify-items-center">
              <Button variant="outline" onClick={() => setLimit((l) => l + PAGE)}>
                {t("files.loadMore")}
              </Button>
            </div>
          ) : null}
        </>
      )}

      <FileViewer
        items={shown}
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
    </div>
  );
}
