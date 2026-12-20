"use client";

import {
  ChevronRight,
  CloudUpload,
  FolderDown,
  LayoutGrid,
  List,
  ListFilter,
  Loader2,
  Pencil,
  Search,
  Star,
  X,
} from "lucide-react";
import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import { useDeferredValue, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { EmptyState } from "@/components/app/empty-state";
import { Screen } from "@/components/app/screen";
import { EmptyBox } from "@/components/illustrations/empty-box";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { Chip, ChipRow } from "@/components/ui/chip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { ROUTES } from "@/config/routes";
import {
  FILE_KINDS,
  formatBytes,
  libraryDb,
  listFolder,
  useLive,
  type FileEntry,
  type FolderSummary,
  type Source,
  sourceLabel,
} from "@/features/library";
import { usePhone } from "@/hooks/use-media";
import { useNow } from "@/hooks/use-relative-time";
import { useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { readStorage, writeStorage } from "@/lib/storage";
import { cn } from "@/lib/utils";
import { AGE_FILTERS, matchesFilters, SIZE_FILTERS, type AgeFilter, type SizeFilter } from "../filters";
import { SORT_KEYS, sortFiles, type Sort } from "../sort";
import { canRenameFolder, folderNameProblem, renameFolder } from "../rename-folder";
import { useSelection, useSelectionKeys } from "../use-selection";
import { useFileActions } from "./file-actions";
import { FileList, FileListSkeleton, FolderList, type ViewMode } from "./file-list";
import { useBulkActions, useEntryActions, useFileMenu } from "./file-menu";
import { useMoveTo } from "./move-dialog";
import { FileViewer } from "./file-viewer";
import { SelectionBar } from "./selection-bar";

const PAGE = 120;
const RECENT = 30;
const VIEW_KEY = "shinduk.view";
const CHIPS = ["all", "favorites", ...FILE_KINDS] as const;
type Show = (typeof CHIPS)[number];

export function useViewMode(): [ViewMode, (v: ViewMode) => void] {
  const [view, setView] = useState<ViewMode>(() =>
    readStorage<ViewMode>(VIEW_KEY, "list") === "grid" ? "grid" : "list",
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
    <Segmented
      label={t("files.view")}
      value={view}
      onChange={onChange}
      iconOnly
      options={[
        { value: "list", label: t("files.view.list"), icon: List },
        { value: "grid", label: t("files.view.grid"), icon: LayoutGrid },
      ]}
    />
  );
}

async function loadAll(): Promise<{ files: FileEntry[]; sources: Source[] }> {
  const db = libraryDb();
  const [files, sources] = await Promise.all([
    db.files.toArray(),
    db.sources.filter((s) => s.kind !== "vault").toArray(),
  ]);
  return { files: files.filter((f) => !f.trashedAt && !f.vault), sources };
}

/** Every source as a folder, counted in one pass. */
function sourceFolders(
  sources: readonly Source[],
  files: readonly FileEntry[],
  t: Parameters<typeof sourceLabel>[1],
): FolderSummary[] {
  const totals = new Map(
    sources.map((s) => [
      s.id,
      { path: s.id, name: sourceLabel(s, t), fileCount: 0, totalSize: 0, latest: 0 },
    ]),
  );
  for (const f of files) {
    const own = totals.get(f.sourceId);
    if (!own) continue;
    own.fileCount += 1;
    own.totalSize += f.size;
    own.latest = Math.max(own.latest, f.modifiedAt);
  }
  // A folder whose backup was stopped stays only while it has files.
  const stopped = new Set(sources.filter((s) => s.removedAt).map((s) => s.id));
  return [...totals.values()].filter((f) => f.fileCount > 0 || !stopped.has(f.path));
}

interface Filters {
  age: AgeFilter;
  size: SizeFilter;
}
const NO_FILTERS: Filters = { age: "any", size: "any" };

export function FilesScreen() {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const phone = usePhone();
  const params = useSearchParams();
  const sourceId = params.get("source") ?? "";
  const path = params.get("path") ?? "";
  const { data, loading } = useLive(
    "files-screen",
    loadAll,
    { files: [], sources: [] },
    { tables: ["files", "sources"], throttleMs: 800, keep: true },
  );
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>(() => CHIPS.find((c) => c === params.get("show")) ?? "all");
  const [sort, setSort] = useState<Sort>({ key: "name", reverse: false });
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [view, setView] = useViewMode();
  const [limit, setLimit] = useState(PAGE);
  // `?open=<file id>`: a file found with search opens right away, also when already on this screen.
  const asked = params.get("open");
  const [seen, setSeen] = useState(asked);
  const [viewing, setViewing] = useState<string | null>(asked);
  if (asked !== seen) {
    setSeen(asked);
    if (asked) setViewing(asked);
  }
  const actions = useFileActions();
  const now = useNow();

  const [renaming, setRenaming] = useState(false);
  /** The files the folder ZIP would hold, while it asks. */
  const [zipping, setZipping] = useState<readonly FileEntry[] | null>(null);
  const go = (next: { source?: string; path?: string }, options: { replace?: boolean } = {}) => {
    const search = new URLSearchParams();
    if (next.source) search.set("source", next.source);
    if (next.path) search.set("path", next.path);
    const qs = search.toString();
    setLimit(PAGE);
    setQuery("");
    const href = `${localeHref(locale, ROUTES.files)}${qs ? `?${qs}` : ""}` as Route;
    if (options.replace) router.replace(href);
    else router.push(href);
  };

  const source = data.sources.find((s) => s.id === sourceId);
  const q = useDeferredValue(query.trim().toLowerCase());
  const filtering = filters.age !== "any" || filters.size !== "any";
  // Anything that narrows the list looks through every folder below this one.
  const searching = q.length > 0 || filtering || show !== "all";
  const atRoot = !source && !searching;
  const prefix = path ? `${path}/` : "";

  let folders: FolderSummary[] = [];
  let found: FileEntry[];
  if (searching) {
    found = data.files.filter(
      (f) =>
        (!source || (f.sourceId === source.id && f.path.startsWith(prefix))) &&
        (show === "all" || (show === "favorites" ? f.favorite : f.kind === show)) &&
        (!q || f.path.toLowerCase().includes(q)) &&
        (!filtering || matchesFilters(f, filters, now)),
    );
  } else if (source) {
    const listing = listFolder(
      data.files.filter((f) => f.sourceId === source.id),
      path,
    );
    folders = listing.folders;
    found = listing.files;
  } else {
    folders = sourceFolders(data.sources, data.files, t);
    found = [];
  }
  const files = atRoot
    ? [...data.files].sort((a, b) => b.uploadedAt - a.uploadedAt).slice(0, RECENT)
    : sortFiles(found, sort);
  const shown = files.slice(0, limit);
  const selection = useSelection(files);
  useSelectionKeys(selection, (entries) => {
    actions.trash(entries);
    selection.clear();
  });
  const entryActions = useEntryActions(actions);
  const menu = useFileMenu(entryActions, (entry) => selection.toggle(entry.id));
  const move = useMoveTo();
  const bulk = useBulkActions(actions, selection, move.action);

  const crumbs = path ? path.split("/") : [];
  const title = crumbs.at(-1) ?? (source ? sourceLabel(source, t) : t("files.title"));
  const up = source
    ? () => go(crumbs.length ? { source: source.id, path: crumbs.slice(0, -1).join("/") } : {})
    : undefined;

  const inFolder = () => data.files.filter((f) => f.sourceId === source?.id && f.path.startsWith(prefix));
  const downloadFolder = (inside: readonly FileEntry[]) => {
    void actions.downloadZip(
      inside,
      `${title}.zip`,
      inside.map((f) => `${title}/${f.path.slice(prefix.length)}`),
    );
  };
  const narrow = (change: () => void) => {
    change();
    setLimit(PAGE);
  };
  const reset = () => {
    setQuery("");
    setShow("all");
    setFilters(NO_FILTERS);
  };

  const search = <SearchField value={query} onChange={(v) => narrow(() => setQuery(v))} />;
  const empty = !loading && data.files.length === 0;

  const folderList = (
    <FolderList
      view={atRoot ? "grid" : view}
      folders={folders}
      onOpen={(p) => (source ? go({ source: source.id, path: p }) : go({ source: p }))}
    />
  );

  return (
    <Screen
      title={title}
      {...(up ? { onBack: up } : {})}
      tools={empty ? undefined : <div className="ml-auto w-full max-w-80">{search}</div>}
      actions={
        empty ? undefined : (
          <>
            {source && !searching && canRenameFolder(source, path) ? (
              <Button
                variant="outline"
                size="icon"
                onClick={() => setRenaming(true)}
                aria-label={t("files.rename")}
                title={t("files.rename")}
              >
                <Pencil aria-hidden="true" className="size-4.5" />
              </Button>
            ) : null}
            {source && !searching && data.files.length ? (
              <Button
                variant="outline"
                size="icon"
                onClick={() => setZipping(inFolder())}
                aria-label={t("files.downloadFolder")}
                title={t("files.downloadFolder")}
              >
                <FolderDown aria-hidden="true" className="size-5" />
              </Button>
            ) : null}
            <FilterButton active={filtering} phone={phone}>
              <FilterPanel
                filters={filters}
                onFilters={(f) => narrow(() => setFilters(f))}
                {...(phone ? { sort, onSort: setSort, view, onView: setView } : {})}
              />
            </FilterButton>
            <div className="hidden rounded-(--control-radius) bg-card shadow-(--shadow-control) md:block">
              <ViewToggle view={view} onChange={setView} />
            </div>
          </>
        )
      }
    >
      {empty ? (
        <EmptyState
          art={<EmptyBox className="text-muted-foreground" />}
          title={t("overview.emptyTitle")}
          body={t("files.emptyLibrary")}
          action={
            <ButtonLink href={localeHref(locale, ROUTES.upload)}>
              <CloudUpload aria-hidden="true" />
              {t("overview.startBackup")}
            </ButtonLink>
          }
        />
      ) : (
        <>
          <div className="mb-4 md:hidden">{search}</div>
          <ChipRow label={t("files.filter")} className="mb-3 md:mb-4">
            {CHIPS.map((c) => (
              <Chip
                key={c}
                on={show === c}
                {...(c === "favorites" ? { icon: Star } : {})}
                onClick={() => narrow(() => setShow(c))}
              >
                {c === "favorites" ? t("files.favorites") : t(`files.kind.${c}`)}
              </Chip>
            ))}
          </ChipRow>

          {source ? (
            <Breadcrumb
              source={sourceLabel(source, t)}
              crumbs={crumbs}
              onRoot={() => go({})}
              onSource={() => go({ source: source.id })}
              onCrumb={(i) => go({ source: source.id, path: crumbs.slice(0, i + 1).join("/") })}
            />
          ) : null}
          {searching && !loading ? (
            <p role="status" className="mb-3 text-[0.8125rem] font-medium text-muted-foreground nums">
              {t("files.items", { count: files.length })}
            </p>
          ) : null}

          {loading ? (
            <FileListSkeleton view={view} />
          ) : (
            <div key={`${sourceId}/${path}`} className="appear">
              {atRoot || shown.length === 0 ? folderList : null}
              {atRoot && shown.length ? (
                <h2 className="mb-3 text-[1.0625rem] font-bold">{t("overview.recent")}</h2>
              ) : null}
              {shown.length ? (
                <FileList
                  items={shown}
                  view={view}
                  selection={selection}
                  onOpen={(entry) => setViewing(entry.id)}
                  onMenu={menu.open}
                  {...(atRoot ? {} : { sort, onSort: setSort })}
                  showPath={searching}
                  lead={atRoot ? null : folderList}
                />
              ) : folders.length === 0 ? (
                <EmptyState
                  title={searching ? t("files.noMatch") : t("files.empty")}
                  action={
                    searching ? (
                      <Button variant="outline" onClick={reset}>
                        {t("files.resetFilters")}
                      </Button>
                    ) : null
                  }
                />
              ) : null}
              {files.length > shown.length ? (
                <LoadMore key={limit} onReach={() => setLimit(limit + PAGE)} />
              ) : null}
            </div>
          )}
        </>
      )}

      <SelectionBar selection={selection} actions={bulk} />
      {move.dialog}
      {menu.menu}
      <ConfirmDialog
        open={zipping !== null}
        onOpenChange={(open) => !open && setZipping(null)}
        title={t("files.zipConfirmTitle", { name: title })}
        body={t("files.zipConfirmBody", {
          count: zipping?.length ?? 0,
          size: formatBytes(zipping?.reduce((sum, f) => sum + f.size, 0) ?? 0),
        })}
        confirmLabel={t("files.download")}
        cancelLabel={t("common.cancel")}
        confirmDisabled={!zipping?.length}
        onConfirm={() => {
          if (zipping) downloadFolder(zipping);
        }}
      />
      {source ? (
        <RenameFolderDialog
          open={renaming}
          onOpenChange={setRenaming}
          current={title}
          note={path ? t("files.renameNote") : null}
          onRename={async (name) => {
            const to = await renameFolder(source.id, path, name);
            if (path) go({ source: source.id, path: to }, { replace: true });
          }}
        />
      ) : null}
      <FileViewer
        items={files}
        viewing={viewing}
        onView={setViewing}
        toolsFor={entryActions}
        onDownload={(entry) => actions.download([entry])}
      />
      {actions.dialogs}
    </Screen>
  );
}

/** Adds the next page of rows before the end is reached. */
function LoadMore({ onReach }: { onReach: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const reach = useEffectEvent(onReach);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && reach(), {
      rootMargin: "900px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <div ref={ref} className="h-px" />;
}

function SearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useT();
  return (
    <div className="relative">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-4 size-4.5 -translate-y-1/2 text-muted-foreground"
      />
      <input
        type="text"
        enterKeyHint="search"
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t("files.searchPlaceholder")}
        aria-label={t("files.searchPlaceholder")}
        className="h-11 w-full rounded-(--control-radius) bg-card pr-11 pl-11 text-base font-medium shadow-(--shadow-control) transition-shadow duration-(--motion-fast) outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
      />
      {value ? (
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => onChange("")}
          aria-label={t("files.clearSearch")}
          className="absolute inset-y-0 right-1 my-auto text-muted-foreground hover:bg-transparent"
        >
          <X aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}

/** A sheet on a phone, a popover on a desktop; a dot when something is filtered. */
function FilterButton({ active, phone, children }: { active: boolean; phone: boolean; children: ReactNode }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const label = t(phone ? "files.sortAndFilter" : "files.filters");
  const face = (
    <>
      <ListFilter aria-hidden="true" className="size-5" />
      {active ? (
        <span
          aria-hidden="true"
          className="absolute top-0.5 right-0.5 size-3 rounded-full border-2 border-card bg-primary"
        />
      ) : null}
    </>
  );
  if (phone) {
    return (
      <>
        <Button
          variant="outline"
          size="icon"
          aria-label={label}
          onClick={() => setOpen(true)}
          className="relative"
        >
          {face}
        </Button>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogTitle>{label}</DialogTitle>
            {children}
          </DialogContent>
        </Dialog>
      </>
    );
  }
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button variant="outline" size="icon" aria-label={label} title={label} className="relative">
            {face}
          </Button>
        }
      />
      <PopoverContent align="end" aria-label={label} className="w-88 rounded-3xl p-5">
        {children}
      </PopoverContent>
    </Popover>
  );
}

function FilterPanel({
  filters,
  onFilters,
  sort,
  onSort,
  view,
  onView,
}: {
  filters: Filters;
  onFilters: (f: Filters) => void;
  sort?: Sort;
  onSort?: (s: Sort) => void;
  view?: ViewMode;
  onView?: (v: ViewMode) => void;
}) {
  const t = useT();
  return (
    <div className="grid gap-5">
      {view && onView ? (
        <Field label={t("files.view")}>
          <Segmented
            label={t("files.view")}
            value={view}
            onChange={onView}
            options={[
              { value: "list", label: t("files.view.listShort"), icon: List },
              { value: "grid", label: t("files.view.gridShort"), icon: LayoutGrid },
            ]}
          />
        </Field>
      ) : null}
      {sort && onSort ? (
        <Field label={t("files.sort")}>
          <Segmented
            label={t("files.sort")}
            value={sort.key}
            onChange={(key) => onSort({ key, reverse: false })}
            options={SORT_KEYS.map((k) => ({ value: k, label: t(`files.sort.${k}`) }))}
          />
        </Field>
      ) : null}
      <Field label={t("files.age")}>
        <div role="group" aria-label={t("files.age")} className="flex flex-wrap gap-2">
          {AGE_FILTERS.map((a) => (
            <Chip key={a} on={filters.age === a} onClick={() => onFilters({ ...filters, age: a })}>
              {t(`files.age.${a}`)}
            </Chip>
          ))}
        </div>
      </Field>
      <Field label={t("files.size")}>
        <div role="group" aria-label={t("files.size")} className="flex flex-wrap gap-2">
          {SIZE_FILTERS.map((s) => (
            <Chip key={s} on={filters.size === s} onClick={() => onFilters({ ...filters, size: s })}>
              {t(`files.size.${s}`)}
            </Chip>
          ))}
        </div>
      </Field>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <p className="text-sm font-bold">{label}</p>
      {children}
    </div>
  );
}

/** Desktop only: a phone has the back button in the bar. */
function Breadcrumb({
  source,
  crumbs,
  onRoot,
  onSource,
  onCrumb,
}: {
  source: string;
  crumbs: readonly string[];
  onRoot: () => void;
  onSource: () => void;
  onCrumb: (index: number) => void;
}) {
  const t = useT();
  const parts = [
    { key: "root", label: t("files.root"), go: onRoot },
    { key: "source", label: source, go: onSource },
    ...crumbs.map((c, i) => ({ key: `${String(i)}-${c}`, label: c, go: () => onCrumb(i) })),
  ];
  return (
    <nav aria-label={t("files.breadcrumb")} className="mb-3 hidden md:block">
      <ol className="-ml-2.5 flex flex-wrap items-center gap-0.5 text-[0.8125rem]">
        {parts.map((p, i) => {
          const last = i === parts.length - 1;
          return (
            <li key={p.key} className="flex min-w-0 items-center gap-0.5">
              {i > 0 ? (
                <ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground/60" />
              ) : null}
              <button
                type="button"
                onClick={p.go}
                aria-current={last ? "page" : undefined}
                className={cn(
                  "max-w-56 truncate rounded-(--control-radius) px-2.5 py-1.5 outline-none hover:bg-card focus-visible:ring-2 focus-visible:ring-ring",
                  last ? "font-bold" : "font-medium text-muted-foreground",
                )}
              >
                {p.label}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function RenameFolderDialog({
  open,
  onOpenChange,
  current,
  note,
  onRename,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  current: string;
  note: string | null;
  onRename: (name: string) => Promise<void>;
}) {
  const t = useT();
  const [name, setName] = useState(current);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName(current);
      setProblem(null);
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (clean === current) return onOpenChange(false);
    const local = folderNameProblem(clean);
    if (local) return setProblem(t(`files.renameErr.${local}`));
    setBusy(true);
    try {
      await onRename(clean);
      toast.success(t("files.renamed"));
      onOpenChange(false);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      setProblem(
        code === "exists" || code === "empty" || code === "slash" || code === "long"
          ? t(`files.renameErr.${code}`)
          : t("common.error", { error: code }),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("files.rename")}</DialogTitle>
          {note ? <DialogDescription>{note}</DialogDescription> : null}
        </DialogHeader>
        <form className="grid gap-4" onSubmit={(e) => void submit(e)}>
          <div className="grid gap-1.5">
            <Input
              autoFocus
              value={name}
              maxLength={120}
              aria-label={t("files.renameLabel")}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? "rename-problem" : undefined}
              onChange={(e) => {
                setName(e.target.value);
                setProblem(null);
              }}
              onFocus={(e) => e.currentTarget.select()}
            />
            {problem ? (
              <p id="rename-problem" role="alert" className="text-sm text-destructive">
                {problem}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy || !name.trim()}>
              {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
