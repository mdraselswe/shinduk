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
import {
  groupByMonth,
  libraryDb,
  rowsWith,
  useLive,
  type FileEntry,
  type MonthGroup,
} from "@/features/library";
import { useNow } from "@/hooks/use-relative-time";
import { useFormatter, useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { cn } from "@/lib/utils";
import { onThisDay } from "../filters";
import { LibraryReady } from "../library-ready";
import { setFavorite } from "../library-actions";
import { oneOfEach, withCopies } from "../same-content";
import { useSelection, useSelectionKeys } from "../use-selection";
import { useFileActions } from "./file-actions";
import { useBulkActions, useEntryActions, useFileMenu } from "./file-menu";
import { useMoveTo } from "./move-dialog";
import { FileThumb } from "./file-thumb";
import { FileViewer } from "./file-viewer";
import { LookAlikeView } from "./look-alike-view";
import { PhotoTimeline, useMonthLabel } from "./photo-timeline";
import { SelectionBar } from "./selection-bar";

const SHOWN = ["all", "videos", "favorites", "similar"] as const;
type Shown = (typeof SHOWN)[number];

const MATCHES: Record<Shown, (f: FileEntry) => boolean> = {
  all: () => true,
  videos: (f) => f.kind === "video",
  favorites: (f) => f.favorite,
  similar: (f) => f.kind === "photo",
};

/** Enough to fill a big screen while the whole library is read. */
const FIRST_PAINT = 240;

/** The read of the newest photos that is going on, if any. */
let newestRead: Promise<unknown> = Promise.resolve();
/** Time to draw the newest photos before the big read keeps the page busy. */
const PAINT_MS = 50;

/** The newest photos and videos, read from the date index: a few milliseconds even in a big library. */
function loadNewest(): Promise<FileEntry[]> {
  const read = libraryDb()
    .files.orderBy("date")
    .reverse()
    .filter((f) => (f.kind === "photo" || f.kind === "video") && !f.trashedAt && !f.vault)
    .limit(FIRST_PAINT)
    .toArray();
  newestRead = Promise.resolve(read).catch(() => undefined);
  return Promise.resolve(read);
}

/** After the newest: the database reads both at once otherwise, and the small read ends with the big one. */
async function loadMedia(): Promise<FileEntry[]> {
  await newestRead;
  await new Promise((resolve) => setTimeout(resolve, PAINT_MS));
  const media = await rowsWith(libraryDb().files, "kind", ["photo", "video"]);
  return media.filter((f) => !f.trashedAt && !f.vault);
}

/** `people`: the People row (src/features/people), passed in by the page. */
export function PhotosScreen({ people }: { people?: ReactNode } = {}) {
  const t = useT();
  const locale = useLocale();
  // Until the whole library is read, the newest photos are already on screen. Asked for first (loadMedia waits).
  const newest = useLive("photos-newest", loadNewest, [], { tables: ["files"], throttleMs: 1000 });
  const whole = useLive("photos", loadMedia, [], {
    tables: ["files"],
    throttleMs: 1000,
    keep: true,
  });
  const early = whole.loading && !newest.loading;
  const data = early ? newest.data : whole.data;
  const loading = whole.loading && newest.loading;
  const [show, setShow] = useState<Shown>("all");
  const [viewing, setViewing] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const jumpRef = useRef<((key: string) => void) | null>(null);
  const base = useFileActions();
  // A photo backed up from two devices is shown once; starring or deleting it acts on every copy.
  const { items, copies } = oneOfEach(data);
  const actions = {
    ...base,
    trash: (entries: readonly FileEntry[]) => base.trash(withCopies(entries, copies)),
    star: (entries: readonly FileEntry[], on: boolean) =>
      setFavorite(
        withCopies(entries, copies).map((f) => f.id),
        on,
      ),
  };

  const months = groupByMonth(show === "all" ? items : items.filter(MATCHES[show]), site.i18n.timeZone);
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
  const memories = now ? onThisDay(items, now, site.i18n.timeZone) : [];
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
      tools={
        empty ? undefined : (
          <div className="ml-2 rounded-(--control-radius) bg-card shadow-(--shadow-control)">{filter}</div>
        )
      }
      actions={
        months.length > 1 && !early ? (
          <Button
            variant="outline"
            size="icon"
            onClick={() => setPicking(true)}
            aria-label={t("photos.scrubber")}
            title={t("photos.scrubber")}
          >
            <CalendarDays aria-hidden="true" className="size-5" />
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
        <div className="appear">
          <div className="px-4 pb-3 md:hidden">{filter}</div>
          {show === "all" ? <LibraryReady value={!whole.loading}>{people}</LibraryReady> : null}
          {show === "all" && memories.length > 0 ? (
            <Memories memories={memories} onOpen={(entry) => setViewing(entry.id)} />
          ) : null}
          {show === "similar" ? (
            <LookAlikeView
              photos={flat}
              ready={!whole.loading}
              onOpen={(entry) => setViewing(entry.id)}
              onTrash={actions.trash}
            />
          ) : flat.length ? (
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
        </div>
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

/** "On this day" in earlier years: the first one big, the rest beside it. */
function Memories({
  memories,
  onOpen,
}: {
  memories: readonly { years: number; items: FileEntry[] }[];
  onOpen: (entry: FileEntry) => void;
}) {
  const t = useT();
  return (
    <section aria-labelledby="memories-h" className="pt-3 pb-4 md:pb-6">
      <h2 id="memories-h" className="mb-3 px-4 text-[1.0625rem] font-bold md:px-0">
        {t("photos.memories")}
      </h2>
      <ul className="no-scrollbar flex snap-x scroll-px-4 gap-3 overflow-x-auto overscroll-x-contain px-4 pb-2 md:gap-4 md:px-0 md:pb-0">
        {memories.map((m, i) => {
          const cover = m.items[0];
          if (!cover) return null;
          return (
            <li
              key={m.years}
              className={cn("h-52 shrink-0 snap-start md:h-60", i === 0 ? "w-64 md:w-104" : "w-40 md:w-56")}
            >
              <button
                type="button"
                onClick={() => onOpen(cover)}
                className="group/memory relative block size-full overflow-hidden rounded-3xl text-left shadow-(--shadow-card) transition-[scale] duration-(--motion-fast) outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:scale-[0.98]"
              >
                <FileThumb
                  entry={cover}
                  className="size-full transition-[scale] duration-(--motion-slow) ease-(--ease-ui) md:group-hover/memory:scale-104"
                />
                <span className="absolute inset-x-0 bottom-0 bg-linear-to-t from-scrim/85 to-transparent p-4 pt-14 text-scrim-foreground md:p-5 md:pt-16">
                  <span
                    className={cn("block font-bold tracking-[-0.025em]", i === 0 ? "text-xl" : "text-base")}
                  >
                    {t("photos.yearsAgo", { count: m.years })}
                  </span>
                  <span className="block text-xs font-medium nums">
                    {t("photos.count", { count: m.items.length })}
                  </span>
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
              <h3 id={`year-${String(year)}`} className="mb-2.5 text-base font-bold nums">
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
                      className="h-11 rounded-xl bg-muted text-sm font-semibold outline-none hover:bg-tint focus-visible:ring-2 focus-visible:ring-ring active:bg-accent pointer-coarse:h-11"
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
      <div className="px-4 pb-3 md:hidden">
        <Skeleton className="h-13 w-full rounded-(--control-radius)" />
      </div>
      <div className="flex h-12 items-center px-4 md:px-0">
        <Skeleton className="h-9 w-44 rounded-(--control-radius)" />
      </div>
      <div className="grid grid-cols-3 gap-1 max-md:mx-4 sm:grid-cols-[repeat(auto-fill,minmax(10.25rem,1fr))] sm:gap-2.5">
        {Array.from({ length: 28 }, (_, i) => (
          <Skeleton key={i} className="aspect-square rounded-md md:rounded-xl" />
        ))}
      </div>
    </div>
  );
}
