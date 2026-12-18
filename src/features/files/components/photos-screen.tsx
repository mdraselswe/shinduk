"use client";

import { CalendarDays, CloudUpload } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { EmptyState } from "@/components/app/empty-state";
import { Screen } from "@/components/app/screen";
import { EmptyBox } from "@/components/illustrations/empty-box";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { site } from "@/config";
import { ROUTES } from "@/config/routes";
import { groupByMonth, libraryDb, useLive, type FileEntry, type MonthGroup } from "@/features/library";
import { useNow } from "@/hooks/use-relative-time";
import { useFormatter, useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { onThisDay } from "../filters";
import { useSelection, useSelectionKeys } from "../use-selection";
import { useFileActions } from "./file-actions";
import { useBulkActions, useEntryActions, useFileMenu } from "./file-menu";
import { useMoveTo } from "./move-dialog";
import { FileThumb } from "./file-thumb";
import { FileViewer } from "./file-viewer";
import { PhotoTimeline, useMonthLabel } from "./photo-timeline";
import { SelectionBar } from "./selection-bar";

const SHOWN = ["all", "videos", "favorites"] as const;
type Shown = (typeof SHOWN)[number];

const MATCHES: Record<Shown, (f: FileEntry) => boolean> = {
  all: () => true,
  videos: (f) => f.kind === "video",
  favorites: (f) => f.favorite,
};

async function loadMedia(): Promise<FileEntry[]> {
  return libraryDb()
    .files.where("kind")
    .anyOf("photo", "video")
    .filter((f) => !f.trashedAt && !f.vault)
    .toArray();
}

/** `people`: the People row (src/features/people), passed in by the page. */
export function PhotosScreen({ people }: { people?: ReactNode } = {}) {
  const t = useT();
  const locale = useLocale();
  const { data, loading } = useLive("photos", loadMedia, [], { tables: ["files"], throttleMs: 1000 });
  const [show, setShow] = useState<Shown>("all");
  const [viewing, setViewing] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const jumpRef = useRef<((key: string) => void) | null>(null);
  const actions = useFileActions();

  const months = groupByMonth(show === "all" ? data : data.filter(MATCHES[show]), site.i18n.timeZone);
  const flat = months.flatMap((m) => m.items);
  const selection = useSelection(flat);
  useSelectionKeys(selection, (entries) => {
    actions.trash(entries);
    selection.clear();
  });
  const entryActions = useEntryActions(actions);
  const menu = useFileMenu(entryActions, (entry) => selection.toggle(entry.id));
  const move = useMoveTo();
  const bulk = useBulkActions(actions, selection, move.action);
  // "Today" is only known in the browser (0 on the server): memories appear after hydration.
  const now = useNow();
  const memories = now ? onThisDay(data, now, site.i18n.timeZone) : [];
  const empty = !loading && data.length === 0;

  const filter = (
    <Segmented
      label={t("files.filter")}
      value={show}
      onChange={(next) => {
        setShow(next);
        window.scrollTo({ top: 0, behavior: "instant" });
      }}
      options={SHOWN.map((s) => ({ value: s, label: t(`photos.show.${s}`) }))}
    />
  );

  return (
    <Screen
      title={t("photos.title")}
      flush
      tools={empty ? undefined : <div className="ml-3">{filter}</div>}
      actions={
        months.length > 1 ? (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setPicking(true)}
            aria-label={t("photos.scrubber")}
            title={t("photos.scrubber")}
          >
            <CalendarDays aria-hidden="true" className="size-5.5 md:size-4.5" />
          </Button>
        ) : undefined
      }
    >
      {loading ? (
        <TimelineSkeleton />
      ) : empty ? (
        <EmptyState
          art={<EmptyBox className="text-muted-foreground" />}
          title={t("photos.empty")}
          body={t("overview.emptyBody")}
          action={
            <ButtonLink href={localeHref(locale, ROUTES.upload)}>
              <CloudUpload aria-hidden="true" />
              {t("overview.startBackup")}
            </ButtonLink>
          }
        />
      ) : (
        <>
          <div className="px-4 pb-1 md:hidden">{filter}</div>
          {show === "all" ? people : null}
          {show === "all" && memories.length > 0 ? (
            <Memories memories={memories} onOpen={(entry) => setViewing(entry.id)} />
          ) : null}
          {flat.length ? (
            <PhotoTimeline
              months={months}
              selection={selection}
              onOpen={(entry) => setViewing(entry.id)}
              onMenu={menu.open}
              jumpRef={jumpRef}
            />
          ) : (
            <EmptyState title={t(show === "videos" ? "photos.noVideos" : "photos.noFavorites")} />
          )}
        </>
      )}

      <MonthPicker
        open={picking}
        onClose={() => setPicking(false)}
        months={months}
        onPick={(key) => {
          setPicking(false);
          jumpRef.current?.(key);
        }}
      />
      <SelectionBar selection={selection} actions={bulk} />
      {move.dialog}
      {menu.menu}
      <FileViewer
        items={flat}
        viewing={viewing}
        onView={setViewing}
        toolsFor={entryActions}
        onDownload={(entry) => actions.download([entry])}
      />
      {actions.dialogs}
    </Screen>
  );
}

/** "On this day" in earlier years. */
function Memories({
  memories,
  onOpen,
}: {
  memories: readonly { years: number; items: FileEntry[] }[];
  onOpen: (entry: FileEntry) => void;
}) {
  const t = useT();
  return (
    <section aria-labelledby="memories-h" className="pt-3 pb-2 md:pt-0 md:pb-4">
      <h2 id="memories-h" className="mb-2.5 px-4 text-[0.9375rem] font-semibold md:px-0 md:text-sm">
        {t("photos.memories")}
      </h2>
      <ul className="no-scrollbar flex snap-x scroll-px-4 gap-2.5 overflow-x-auto overscroll-x-contain px-4 md:px-0">
        {memories.map((m) => {
          const cover = m.items[0];
          if (!cover) return null;
          return (
            <li key={m.years} className="w-34 shrink-0 snap-start md:w-40">
              <button
                type="button"
                onClick={() => onOpen(cover)}
                className="block w-full rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <FileThumb entry={cover} className="aspect-4/5 w-full rounded-xl" />
                <span className="mt-1.5 block text-[0.8125rem] font-medium">
                  {t("photos.yearsAgo", { count: m.years })}
                </span>
                <span className="block text-xs text-muted-foreground nums">
                  {t("photos.count", { count: m.items.length })}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function MonthPicker({
  open,
  onClose,
  months,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  months: readonly MonthGroup<FileEntry>[];
  onPick: (key: string) => void;
}) {
  const t = useT();
  const fmt = useFormatter();
  const label = useMonthLabel();
  const years = [...new Set(months.map((m) => m.year))];
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogTitle>{t("photos.scrubber")}</DialogTitle>
        <div className="grid gap-5">
          {years.map((year) => (
            <section key={year} aria-labelledby={`year-${String(year)}`}>
              <h3 id={`year-${String(year)}`} className="mb-2 text-sm font-medium text-muted-foreground nums">
                {fmt.number(year, { useGrouping: false })}
              </h3>
              <div className="grid grid-cols-4 gap-2">
                {months
                  .filter((m) => m.year === year)
                  .reverse()
                  .map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      aria-label={`${label(m)}, ${t("photos.count", { count: m.items.length })}`}
                      onClick={() => onPick(m.key)}
                      className="h-10 rounded-lg bg-muted text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:bg-accent pointer-coarse:h-11"
                    >
                      {fmt.date(Date.UTC(m.year, m.month - 1, 15), { month: "short" })}
                    </button>
                  ))}
              </div>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TimelineSkeleton() {
  const t = useT();
  return (
    <div role="status" aria-label={t("app.loading")}>
      <div className="px-4 pb-1 md:hidden">
        <Skeleton className="h-11 w-full rounded-lg" />
      </div>
      <div className="flex h-12 items-center px-4 md:px-0">
        <Skeleton className="h-4 w-32 rounded" />
      </div>
      <div className="grid grid-cols-3 gap-0.5 sm:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] sm:gap-1">
        {Array.from({ length: 28 }, (_, i) => (
          <Skeleton key={i} className="aspect-square rounded-none md:rounded-sm" />
        ))}
      </div>
    </div>
  );
}
