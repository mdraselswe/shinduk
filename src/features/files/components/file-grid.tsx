"use client";

import { Check, Download, Folder, Info, MoreVertical, Share2, Star, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBytes, type FileEntry, type FolderSummary } from "@/features/library";
import { useFormatter, useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { FileThumb, useDisplayName } from "./file-thumb";

export type ViewMode = "grid" | "list";

export interface RowActions {
  download: (entries: readonly FileEntry[]) => void;
  share: (entries: readonly FileEntry[]) => void;
  info: (entry: FileEntry) => void;
  trash?: (entries: readonly FileEntry[]) => void;
  favorite?: (entry: FileEntry) => void;
  /** Extra menu items (e.g. restore in the trash). */
  extra?: (entry: FileEntry) => ReactNode;
}

function SelectBox({
  selected,
  label,
  onToggle,
  className,
}: {
  selected: boolean;
  label: string;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={cn(
        "grid size-6 place-items-center rounded-full border-2 transition-[opacity,transform] duration-(--motion-fast)",
        selected
          ? "border-primary bg-primary text-primary-foreground"
          : "border-card bg-scrim/30 text-transparent",
        className,
      )}
    >
      <Check aria-hidden="true" className="size-3.5" strokeWidth={3} />
    </button>
  );
}

function RowMenu({ entry, actions }: { entry: FileEntry; actions: RowActions }) {
  const t = useT();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("common.more")}
            onClick={(e) => e.stopPropagation()}
          >
            <MoreVertical aria-hidden="true" />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onClick={() => actions.download([entry])}>
          <Download aria-hidden="true" />
          {t("files.download")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => actions.share([entry])}>
          <Share2 aria-hidden="true" />
          {t("files.share")}
        </DropdownMenuItem>
        {actions.favorite ? (
          <DropdownMenuItem onClick={() => actions.favorite?.(entry)}>
            <Star aria-hidden="true" />
            {entry.favorite ? t("files.unfavorite") : t("files.favorite")}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onClick={() => actions.info(entry)}>
          <Info aria-hidden="true" />
          {t("files.info")}
        </DropdownMenuItem>
        {actions.extra?.(entry)}
        {actions.trash ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => actions.trash?.([entry])}>
              <Trash2 aria-hidden="true" />
              {t("files.trash")}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function GridCard({
  entry,
  selected,
  selecting,
  onToggle,
  onOpen,
  actions,
}: {
  entry: FileEntry;
  selected: boolean;
  selecting: boolean;
  onToggle: () => void;
  onOpen: () => void;
  actions: RowActions;
}) {
  const t = useT();
  const name = useDisplayName(entry);
  return (
    <li className="group relative [contain-intrinsic-size:auto_220px] [content-visibility:auto]">
      <button
        type="button"
        onClick={selecting ? onToggle : onOpen}
        className={cn(
          "block w-full overflow-hidden rounded-xl border bg-card text-left shadow-(--shadow-card) transition-[transform,box-shadow] duration-(--motion-fast) ease-(--ease-out) hover:-translate-y-0.5 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
          selected && "ring-2 ring-primary",
        )}
        aria-label={`${t("files.open")}: ${name}`}
      >
        <FileThumb
          entry={entry}
          className={cn(
            "aspect-square w-full transition-transform duration-(--motion-base)",
            selected && "scale-[0.92] rounded-lg",
          )}
        />
        <span className="block px-2.5 pt-2 pr-9 pb-2.5">
          <span className="block truncate text-sm font-medium">{name}</span>
          <span className="block text-xs text-muted-foreground">{formatBytes(entry.size)}</span>
        </span>
      </button>
      <SelectBox
        selected={selected}
        label={t("files.select", { name })}
        onToggle={onToggle}
        className={cn(
          "absolute top-2 left-2",
          !selecting &&
            !selected &&
            "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100",
        )}
      />
      {entry.favorite ? (
        <Star
          aria-hidden="true"
          className="absolute top-2.5 right-2.5 size-4 fill-highlight text-highlight drop-shadow"
        />
      ) : null}
      <div className="absolute right-1 bottom-1.5">
        <RowMenu entry={entry} actions={actions} />
      </div>
    </li>
  );
}

function ListRow({
  entry,
  selected,
  selecting,
  onToggle,
  onOpen,
  actions,
  showPath,
}: {
  entry: FileEntry;
  selected: boolean;
  selecting: boolean;
  onToggle: () => void;
  onOpen: () => void;
  actions: RowActions;
  showPath: boolean;
}) {
  const t = useT();
  const fmt = useFormatter();
  const name = useDisplayName(entry);
  const path = useDisplayName({ name: entry.path, vault: entry.vault });
  return (
    <li
      className={cn(
        "group flex items-center gap-3 px-2 py-2 [contain-intrinsic-size:auto_56px] [content-visibility:auto] sm:px-3",
        selected && "bg-primary/5",
      )}
    >
      <SelectBox
        selected={selected}
        label={t("files.select", { name })}
        onToggle={onToggle}
        className={cn(!selected && "border-border bg-transparent")}
      />
      <button
        type="button"
        onClick={selecting ? onToggle : onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <FileThumb entry={entry} className="size-10 shrink-0 rounded-lg" iconClassName="size-5" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 truncate text-sm font-medium">
            <span className="truncate">{name}</span>
            {entry.favorite ? (
              <Star aria-hidden="true" className="size-3.5 shrink-0 fill-highlight text-highlight" />
            ) : null}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {showPath ? path : fmt.date(entry.date, { dateStyle: "medium" })}
          </span>
        </span>
        <span className="hidden shrink-0 text-sm text-muted-foreground tabular-nums sm:block">
          {fmt.date(entry.date, { dateStyle: "medium" })}
        </span>
        <span className="w-16 shrink-0 text-right text-sm text-muted-foreground tabular-nums">
          {formatBytes(entry.size)}
        </span>
      </button>
      <RowMenu entry={entry} actions={actions} />
    </li>
  );
}

export function FolderTiles({
  folders,
  onOpen,
  view,
}: {
  folders: readonly FolderSummary[];
  onOpen: (path: string) => void;
  view: ViewMode;
}) {
  const t = useT();
  if (!folders.length) return null;
  return (
    <section aria-label={t("files.folders")} className="mb-6">
      <ul
        className={cn(
          view === "grid"
            ? "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
            : "divide-y rounded-xl border bg-card",
        )}
      >
        {folders.map((f) => (
          <li key={f.path}>
            <button
              type="button"
              onClick={() => onOpen(f.path)}
              className={cn(
                "flex w-full items-center gap-3 text-left transition-colors duration-(--motion-fast) focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                view === "grid"
                  ? "rounded-xl border bg-card p-3 shadow-(--shadow-card) hover:bg-muted"
                  : "px-3 py-2.5 hover:bg-muted",
              )}
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-highlight/15">
                <Folder aria-hidden="true" className="size-5 fill-highlight/30 text-foreground" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{f.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {t("files.items", { count: f.fileCount })} · {formatBytes(f.totalSize)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Grid or list of files with selection. */
export function FileGrid({
  items,
  view,
  selected,
  onToggle,
  onOpen,
  actions,
  showPath = false,
}: {
  items: readonly FileEntry[];
  view: ViewMode;
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onOpen: (index: number) => void;
  actions: RowActions;
  showPath?: boolean;
}) {
  const selecting = selected.size > 0;
  if (view === "list") {
    return (
      <ul className="divide-y rounded-xl border bg-card">
        {items.map((entry, index) => (
          <ListRow
            key={entry.id}
            entry={entry}
            selected={selected.has(entry.id)}
            selecting={selecting}
            onToggle={() => onToggle(entry.id)}
            onOpen={() => onOpen(index)}
            actions={actions}
            showPath={showPath}
          />
        ))}
      </ul>
    );
  }
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
      {items.map((entry, index) => (
        <GridCard
          key={entry.id}
          entry={entry}
          selected={selected.has(entry.id)}
          selecting={selecting}
          onToggle={() => onToggle(entry.id)}
          onOpen={() => onOpen(index)}
          actions={actions}
        />
      ))}
    </ul>
  );
}

/** Loading twin of FileGrid. */
export function FileGridSkeleton({ view = "grid", count = 12 }: { view?: ViewMode; count?: number }) {
  const t = useT();
  return (
    <div role="status" aria-label={t("app.loading")}>
      {view === "grid" ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {Array.from({ length: count }, (_, i) => (
            <li key={i} className="overflow-hidden rounded-xl border bg-card">
              <Skeleton className="aspect-square w-full rounded-none" />
              <div className="grid gap-1.5 p-2.5">
                <Skeleton className="h-[1lh] w-3/4 text-sm" />
                <Skeleton className="h-[1lh] w-1/3 text-xs" />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {Array.from({ length: count }, (_, i) => (
            <li key={i} className="flex items-center gap-3 px-3 py-2">
              <Skeleton className="size-10 rounded-lg" />
              <div className="grid flex-1 gap-1.5">
                <Skeleton className="h-[1lh] w-1/2 text-sm" />
                <Skeleton className="h-[1lh] w-1/4 text-xs" />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Sticky bar with bulk actions while something is selected. */
export function SelectionBar({
  count,
  onClear,
  onSelectAll,
  children,
}: {
  count: number;
  onClear: () => void;
  onSelectAll: () => void;
  children: ReactNode;
}) {
  const t = useT();
  if (!count) return null;
  return (
    <div
      role="toolbar"
      aria-label={t("files.selected", { count })}
      className="sticky top-16 z-20 mb-4 flex reveal flex-wrap items-center gap-2 rounded-xl border bg-popover p-2 shadow-(--shadow-overlay)"
    >
      <span className="px-2 text-sm font-medium" aria-live="polite">
        {t("files.selected", { count })}
      </span>
      <Button variant="ghost" size="sm" onClick={onSelectAll}>
        {t("files.selectAll")}
      </Button>
      <Button variant="ghost" size="sm" onClick={onClear}>
        {t("files.clearSelection")}
      </Button>
      <div className="ml-auto flex flex-wrap items-center gap-1">{children}</div>
    </div>
  );
}
