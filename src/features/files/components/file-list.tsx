"use client";

import { ArrowDown, ArrowUp, Ellipsis, Folder, Star } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { IconTile, toneAt } from "@/components/app/icon-tile";
import { Button } from "@/components/ui/button";
import type { MenuAnchor } from "@/components/ui/action-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBytes, type FileEntry, type FolderSummary } from "@/features/library";
import { useLongPress } from "@/hooks/use-long-press";
import { useFormatter, useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { nextSort, type Sort, type SortKey } from "../sort";
import type { Selection } from "../use-selection";
import { FileThumb, useDisplayName, VideoMark } from "./file-thumb";
import { SelectMark } from "./select-mark";

export type ViewMode = "grid" | "list";

interface ItemProps {
  entry: FileEntry;
  selected: boolean;
  selecting: boolean;
  onToggle: (range?: boolean) => void;
  onOpen: () => void;
  onMenu: (anchor: MenuAnchor) => void;
}

/** Click, hold and right click mean the same on a row, a card and a photo. */
export function useItemEvents({
  selecting,
  onToggle,
  onOpen,
  onMenu,
}: Omit<ItemProps, "entry" | "selected">) {
  const hold = useLongPress(() => onToggle());
  return {
    item: {
      ...hold,
      onContextMenu: (e: MouseEvent) => {
        e.preventDefault();
        // On a touch screen this is the hold, which already selected the file.
        if (window.matchMedia("(pointer: coarse)").matches) return;
        onMenu({ x: e.clientX, y: e.clientY });
      },
    },
    press: {
      onClick: (e: MouseEvent) => {
        if (selecting || e.shiftKey || e.ctrlKey || e.metaKey) onToggle(e.shiftKey);
        else onOpen();
      },
    },
  };
}

// Phone: picture, name, menu. Desktop: a table with the same cells in columns.
const COLUMNS =
  "grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-x-3 md:grid-cols-[1.75rem_2.75rem_minmax(0,1fr)_7.5rem_5.5rem_2.25rem] lg:grid-cols-[1.75rem_2.75rem_minmax(0,1fr)_7rem_8rem_6rem_2.25rem]";
const CELL = "nums hidden truncate text-[0.8125rem] text-muted-foreground md:block";

function FileRow({ showPath, ...props }: ItemProps & { showPath: boolean }) {
  const { entry, selected, selecting, onToggle, onMenu } = props;
  const t = useT();
  const fmt = useFormatter();
  const name = useDisplayName(entry);
  const path = useDisplayName({ name: entry.path, vault: entry.vault });
  const { item, press } = useItemEvents(props);
  const folder = path.split("/").slice(0, -1).join("/");
  const date = fmt.date(entry.date, { dateStyle: "medium" });
  return (
    <li
      {...item}
      className={cn(
        COLUMNS,
        "group relative min-h-17 px-4 [contain-intrinsic-size:auto_68px] [content-visibility:auto] md:min-h-15 md:rounded-2xl md:px-3 md:[contain-intrinsic-size:auto_60px]",
        selected ? "bg-tint" : "md:hover:bg-muted",
      )}
    >
      <SelectMark
        selected={selected}
        label={t("files.select", { name })}
        onToggle={onToggle}
        className={cn(
          "relative z-1 md:size-7",
          selecting
            ? "max-md:col-start-1 max-md:row-start-1 max-md:size-11"
            : "max-md:hidden md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100",
        )}
      />
      <span className={cn("relative", selecting && "max-md:hidden")}>
        <FileThumb entry={entry} className="size-11 rounded-lg" iconClassName="size-5" />
      </span>
      <button
        type="button"
        {...press}
        // The whole row opens the file: the button covers it, other controls sit above.
        className="min-w-0 text-left outline-none before:absolute before:inset-0 before:rounded-2xl focus-visible:before:ring-2 focus-visible:before:ring-ring focus-visible:before:ring-inset"
      >
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[0.9375rem] font-medium md:text-sm">{name}</span>
          {entry.favorite ? (
            <Star aria-hidden="true" className="size-3.5 shrink-0 fill-highlight text-highlight" />
          ) : null}
        </span>
        <span className="block truncate text-[0.8125rem] text-muted-foreground nums md:hidden">
          {formatBytes(entry.size)}, {date}
        </span>
        {showPath && folder ? (
          <span className="block truncate text-xs text-muted-foreground max-md:hidden">{folder}</span>
        ) : null}
      </button>
      <span className={cn(CELL, "md:hidden lg:block")}>{t(`files.one.${entry.kind}`)}</span>
      <span className={CELL}>{date}</span>
      <span className={cn(CELL, "text-right")}>{formatBytes(entry.size)}</span>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`${t("common.more")}: ${name}`}
        onClick={(e) => onMenu(e.currentTarget)}
        className={cn(
          "relative z-1 text-muted-foreground max-md:-mr-2 md:size-8 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100 md:pointer-coarse:opacity-100",
          selecting && "max-md:invisible",
        )}
      >
        <Ellipsis aria-hidden="true" />
      </Button>
    </li>
  );
}

function SortHead({
  name,
  label,
  sort,
  onSort,
  className,
}: {
  name: SortKey;
  label: string;
  sort: Sort;
  onSort: (s: Sort) => void;
  className?: string;
}) {
  const on = sort.key === name;
  // Names run A→Z going down; dates and sizes run from the newest and biggest down.
  const Arrow = (name === "name") === sort.reverse ? ArrowDown : ArrowUp;
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onSort(nextSort(sort, name))}
      className={cn(
        "flex h-9 items-center gap-1 rounded-(--control-radius) text-xs font-semibold outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
        on ? "text-foreground" : "text-muted-foreground",
        className,
      )}
    >
      {label}
      <Arrow aria-hidden="true" className={cn("size-3", !on && "invisible")} />
    </button>
  );
}

function GridCard(props: ItemProps) {
  const { entry, selected, selecting, onToggle, onMenu } = props;
  const t = useT();
  const name = useDisplayName(entry);
  const { item, press } = useItemEvents(props);
  return (
    <li
      {...item}
      className="group relative min-w-0 overflow-hidden rounded-2xl bg-card shadow-(--shadow-card) transition-[translate,box-shadow] duration-(--motion-base) ease-(--ease-ui) [contain-intrinsic-size:auto_220px] [content-visibility:auto] md:hover:-translate-y-0.5 md:hover:shadow-(--shadow-card-hover)"
    >
      <button
        type="button"
        {...press}
        aria-label={name}
        className="block w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span
          className={cn(
            "relative block overflow-hidden transition-[scale,border-radius] duration-(--motion-fast)",
            selected && "scale-[0.92] rounded-lg ring-3 ring-primary",
          )}
        >
          <FileThumb entry={entry} className="aspect-4/3 w-full" iconClassName="size-8" />
          <VideoMark entry={entry} />
        </span>
      </button>
      <div className="flex items-center gap-1 py-1.5 pr-1.5 pl-3">
        <div className="min-w-0 flex-1">
          <p aria-hidden="true" className="truncate text-[0.8125rem] font-semibold">
            {name}
          </p>
          <p className="text-xs text-muted-foreground nums">{formatBytes(entry.size)}</p>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`${t("common.more")}: ${name}`}
          onClick={(e) => onMenu(e.currentTarget)}
          className="text-muted-foreground"
        >
          <Ellipsis aria-hidden="true" />
        </Button>
      </div>
      <SelectMark
        selected={selected}
        label={t("files.select", { name })}
        onToggle={onToggle}
        onPicture={entry.kind === "photo" || entry.kind === "video"}
        className={cn(
          "absolute top-1 left-1",
          !selecting &&
            "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:hidden",
        )}
      />
      {entry.favorite ? (
        <Star
          aria-hidden="true"
          className="pointer-events-none absolute top-3 right-3 size-4 fill-highlight text-highlight"
        />
      ) : null}
    </li>
  );
}

const GRID =
  "grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] md:gap-4";

/** Folders above the files of a folder: rows in a list, tiles in a grid. */
export function FolderList({
  folders,
  view,
  onOpen,
  onMenu,
}: {
  folders: readonly FolderSummary[];
  view: ViewMode;
  onOpen: (path: string) => void;
  onMenu: (folder: FolderSummary, anchor: MenuAnchor) => void;
}) {
  const t = useT();
  const fmt = useFormatter();
  if (!folders.length) return null;
  const more = (f: FolderSummary, className: string) => (
    <Button
      variant="ghost"
      size="icon"
      aria-label={`${t("common.more")}: ${f.name}`}
      onClick={(e) => onMenu(f, e.currentTarget)}
      className={cn("absolute top-1/2 -translate-y-1/2 text-muted-foreground", className)}
    >
      <Ellipsis aria-hidden="true" />
    </Button>
  );
  const onContextMenu = (f: FolderSummary) => (e: MouseEvent) => {
    e.preventDefault();
    onMenu(f, { x: e.clientX, y: e.clientY });
  };
  if (view === "grid") {
    return (
      <ul
        aria-label={t("files.folders")}
        className="mb-7 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] md:gap-4"
      >
        {folders.map((f, i) => (
          <li key={f.path} className="group relative" onContextMenu={onContextMenu(f)}>
            <button
              type="button"
              onClick={() => onOpen(f.path)}
              className="flex w-full items-center gap-4 rounded-3xl bg-card p-3.5 pr-14 text-left shadow-(--shadow-card) transition-[translate,box-shadow,scale] duration-(--motion-base) ease-(--ease-ui) outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] md:p-4 md:hover:-translate-y-0.5 md:hover:shadow-(--shadow-card-hover)"
            >
              <IconTile
                icon={Folder}
                tone={toneAt(i)}
                className="size-13 rounded-xl"
                iconClassName="size-6 fill-current/25"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[0.9375rem] font-bold">{f.name}</span>
                <span className="block truncate text-xs text-muted-foreground nums">
                  {t("files.items", { count: f.fileCount })}, {formatBytes(f.totalSize)}
                </span>
              </span>
            </button>
            {more(f, "right-2.5 md:transition-[translate] md:group-hover:-translate-y-[calc(50%+2px)]")}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <ul aria-label={t("files.folders")} className="-mx-4 md:-mx-3">
      {folders.map((f, i) => (
        <li key={f.path} className="relative" onContextMenu={onContextMenu(f)}>
          <button
            type="button"
            onClick={() => onOpen(f.path)}
            className={cn(
              COLUMNS,
              "min-h-17 w-full px-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-muted md:min-h-15 md:rounded-2xl md:px-3 md:hover:bg-muted",
            )}
          >
            <span className="max-md:hidden" />
            <IconTile icon={Folder} tone={toneAt(i)} className="size-11" iconClassName="fill-current/25" />
            <span className="min-w-0">
              <span className="block truncate text-[0.9375rem] font-bold md:text-sm">{f.name}</span>
              <span className="block truncate text-[0.8125rem] text-muted-foreground nums md:hidden">
                {t("files.items", { count: f.fileCount })}, {formatBytes(f.totalSize)}
              </span>
            </span>
            <span className={cn(CELL, "md:hidden lg:block")}>{t("files.items", { count: f.fileCount })}</span>
            <span className={CELL}>{f.latest ? fmt.date(f.latest, { dateStyle: "medium" }) : ""}</span>
            <span className={cn(CELL, "text-right")}>{formatBytes(f.totalSize)}</span>
          </button>
          {more(f, "right-2 md:right-2.5 md:size-8")}
        </li>
      ))}
    </ul>
  );
}

/** Files as rows or cards, with selection, a menu per file and, on a desktop, sortable columns. */
export function FileList({
  items,
  view,
  selection,
  onOpen,
  onMenu,
  sort,
  onSort,
  showPath = false,
  lead,
}: {
  items: readonly FileEntry[];
  view: ViewMode;
  selection: Selection;
  onOpen: (entry: FileEntry) => void;
  onMenu: (entry: FileEntry, anchor: MenuAnchor) => void;
  sort?: Sort;
  onSort?: (sort: Sort) => void;
  showPath?: boolean;
  /** Folders, between the column heads and the files. */
  lead?: ReactNode;
}) {
  const t = useT();
  const props = (entry: FileEntry): ItemProps => ({
    entry,
    selected: selection.ids.has(entry.id),
    selecting: selection.ids.size > 0,
    onToggle: (range) => selection.toggle(entry.id, range),
    onOpen: () => onOpen(entry),
    onMenu: (anchor) => onMenu(entry, anchor),
  });
  if (view === "grid") {
    return (
      <>
        {lead}
        <ul className={GRID}>
          {items.map((entry) => (
            <GridCard key={entry.id} {...props(entry)} />
          ))}
        </ul>
      </>
    );
  }
  return (
    <div className="rounded-3xl bg-card py-2 shadow-(--shadow-card) max-md:overflow-hidden md:p-3">
      {sort && onSort ? (
        <div
          role="group"
          aria-label={t("files.sort")}
          className={cn(COLUMNS, "mb-2 hidden border-b px-3 pb-2 md:grid")}
        >
          <SortHead
            name="name"
            label={t("files.sort.name")}
            sort={sort}
            onSort={onSort}
            className="md:col-start-2 md:col-end-4"
          />
          <span className="hidden text-xs font-semibold text-muted-foreground lg:block">
            {t("files.filter")}
          </span>
          <SortHead name="date" label={t("files.sort.date")} sort={sort} onSort={onSort} />
          <SortHead
            name="size"
            label={t("files.sort.size")}
            sort={sort}
            onSort={onSort}
            className="flex-row-reverse"
          />
        </div>
      ) : null}
      {lead ? <div className="mx-4 md:mx-3">{lead}</div> : null}
      <ul>
        {items.map((entry) => (
          <FileRow key={entry.id} {...props(entry)} showPath={showPath} />
        ))}
      </ul>
    </div>
  );
}

/** Loading twin of FileList. */
export function FileListSkeleton({ view = "list", count = 10 }: { view?: ViewMode; count?: number }) {
  const t = useT();
  return (
    <div role="status" aria-label={t("app.loading")}>
      {view === "grid" ? (
        <div className={GRID}>
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className="overflow-hidden rounded-2xl bg-card shadow-(--shadow-card)">
              <Skeleton className="aspect-4/3 w-full rounded-none" />
              <Skeleton className="mt-3 ml-3 h-3.5 w-3/5 rounded" />
              <Skeleton className="mt-1.5 mb-3 ml-3 h-3 w-1/3 rounded" />
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-3xl bg-card px-4 py-2 shadow-(--shadow-card) md:p-3">
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className="flex h-17 items-center gap-3 md:h-15 md:pl-13">
              <Skeleton className="size-11 rounded-lg" />
              <div className="grid flex-1 gap-1.5">
                <Skeleton className="h-3.5 w-1/2 rounded md:w-1/4" />
                <Skeleton className="h-3 w-1/4 rounded md:hidden" />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
