"use client";

import { ArrowDown, ArrowUp, ChevronRight, Ellipsis, Folder, Star } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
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
  "grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-x-3 md:grid-cols-[1.75rem_2.25rem_minmax(0,1fr)_7.5rem_5.5rem_2.25rem] lg:grid-cols-[1.75rem_2.25rem_minmax(0,1fr)_7rem_8rem_6rem_2.25rem]";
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
        "group relative min-h-15 px-4 [contain-intrinsic-size:auto_60px] [content-visibility:auto] md:min-h-11 md:rounded-lg md:px-2 md:[contain-intrinsic-size:auto_44px]",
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
        <FileThumb
          entry={entry}
          className="size-11 rounded-lg md:size-9 md:rounded-md"
          iconClassName="size-5"
        />
      </span>
      <button
        type="button"
        {...press}
        // The whole row opens the file: the button covers it, other controls sit above.
        className="min-w-0 text-left outline-none before:absolute before:inset-0 before:rounded-lg focus-visible:before:ring-2 focus-visible:before:ring-ring focus-visible:before:ring-inset"
      >
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[0.9375rem] md:text-sm">{name}</span>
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
        "flex h-8 items-center gap-1 rounded-md text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
        on ? "font-medium text-foreground" : "text-muted-foreground",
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
      className="group relative min-w-0 [contain-intrinsic-size:auto_200px] [content-visibility:auto]"
    >
      <button
        type="button"
        {...press}
        aria-label={name}
        className="block w-full rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <span
          className={cn(
            "relative block overflow-hidden rounded-xl transition-[scale] duration-(--motion-fast)",
            selected && "scale-[0.94]",
          )}
        >
          <FileThumb entry={entry} className="aspect-4/3 w-full" iconClassName="size-8" />
          <VideoMark entry={entry} />
        </span>
      </button>
      <div className="flex items-center gap-1 pt-1.5 pl-0.5">
        <div className="min-w-0 flex-1">
          <p aria-hidden="true" className="truncate text-[0.8125rem] font-medium">
            {name}
          </p>
          <p className="text-xs text-muted-foreground nums">{formatBytes(entry.size)}</p>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`${t("common.more")}: ${name}`}
          onClick={(e) => onMenu(e.currentTarget)}
          className="-mr-1 text-muted-foreground"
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
          "absolute top-0.5 left-0.5",
          !selecting &&
            "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:hidden",
        )}
      />
      {entry.favorite ? (
        <Star
          aria-hidden="true"
          className="pointer-events-none absolute top-2.5 right-2.5 size-4 fill-highlight text-highlight"
        />
      ) : null}
    </li>
  );
}

const GRID =
  "grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3 md:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] md:gap-x-4 md:gap-y-5";

/** Folders above the files of a folder: rows in a list, tiles in a grid. */
export function FolderList({
  folders,
  view,
  onOpen,
}: {
  folders: readonly FolderSummary[];
  view: ViewMode;
  onOpen: (path: string) => void;
}) {
  const t = useT();
  const fmt = useFormatter();
  if (!folders.length) return null;
  const icon = (
    <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-tint md:size-9 md:rounded-md">
      <Folder aria-hidden="true" className="size-5 fill-primary/25 text-primary md:size-4.5" />
    </span>
  );
  if (view === "grid") {
    return (
      <ul
        aria-label={t("files.folders")}
        className="mb-6 grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] md:gap-3"
      >
        {folders.map((f) => (
          <li key={f.path}>
            <button
              type="button"
              onClick={() => onOpen(f.path)}
              className="flex w-full items-center gap-3 rounded-xl border bg-card p-2.5 text-left transition-colors duration-(--motion-fast) outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring active:bg-muted"
            >
              {icon}
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{f.name}</span>
                <span className="block truncate text-xs text-muted-foreground nums">
                  {t("files.items", { count: f.fileCount })}, {formatBytes(f.totalSize)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <ul aria-label={t("files.folders")} className="-mx-4 md:-mx-2">
      {folders.map((f) => (
        <li key={f.path}>
          <button
            type="button"
            onClick={() => onOpen(f.path)}
            className={cn(
              COLUMNS,
              "min-h-15 w-full px-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-muted md:min-h-11 md:rounded-lg md:px-2 md:hover:bg-muted",
            )}
          >
            <span className="max-md:hidden" />
            {icon}
            <span className="min-w-0">
              <span className="block truncate text-[0.9375rem] font-medium md:text-sm">{f.name}</span>
              <span className="block truncate text-[0.8125rem] text-muted-foreground nums md:hidden">
                {t("files.items", { count: f.fileCount })}, {formatBytes(f.totalSize)}
              </span>
            </span>
            <span className={cn(CELL, "md:hidden lg:block")}>{t("files.items", { count: f.fileCount })}</span>
            <span className={CELL}>{f.latest ? fmt.date(f.latest, { dateStyle: "medium" }) : ""}</span>
            <span className={cn(CELL, "text-right")}>{formatBytes(f.totalSize)}</span>
            <ChevronRight
              aria-hidden="true"
              className="size-4 justify-self-end text-muted-foreground/60 md:justify-self-center"
            />
          </button>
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
    <div className="-mx-4 md:-mx-2">
      {sort && onSort ? (
        <div
          role="group"
          aria-label={t("files.sort")}
          className={cn(COLUMNS, "mb-1 hidden border-b px-2 pb-1 md:grid")}
        >
          <SortHead
            name="name"
            label={t("files.sort.name")}
            sort={sort}
            onSort={onSort}
            className="md:col-start-2 md:col-end-4"
          />
          <span className="hidden text-xs text-muted-foreground lg:block">{t("files.filter")}</span>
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
      {lead ? <div className="mx-4 md:mx-2">{lead}</div> : null}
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
            <div key={i}>
              <Skeleton className="aspect-4/3 w-full rounded-xl" />
              <Skeleton className="mt-2 h-3.5 w-3/4 rounded" />
              <Skeleton className="mt-1.5 h-3 w-1/3 rounded" />
            </div>
          ))}
        </div>
      ) : (
        <div>
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className="flex h-15 items-center gap-3 md:h-11 md:pl-9">
              <Skeleton className="size-11 rounded-lg md:size-9 md:rounded-md" />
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
