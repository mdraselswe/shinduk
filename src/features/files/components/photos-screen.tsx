"use client";

import { Check, CloudUpload, Download, Share2, Sparkles, Trash2, Video, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/app/empty-state";
import { ScreenHeader } from "@/components/app/screen-header";
import { EmptyBox } from "@/components/illustrations/empty-box";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { Skeleton } from "@/components/ui/skeleton";
import { site } from "@/config";
import { ROUTES } from "@/config/routes";
import { groupByMonth, libraryDb, useLive, type FileEntry } from "@/features/library";
import { useNow } from "@/hooks/use-relative-time";
import { useFormatter, useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { cn } from "@/lib/utils";
import { onThisDay } from "../filters";
import { useFileActions } from "./file-actions";
import { SelectionBar } from "./file-grid";
import { FileThumb, useDisplayName } from "./file-thumb";
import { FileViewer } from "./file-viewer";
import { useSelection } from "./files-screen";

const STEP = 240;

async function loadMedia(): Promise<FileEntry[]> {
  return libraryDb()
    .files.where("kind")
    .anyOf("photo", "video")
    .filter((f) => !f.trashedAt && !f.vault)
    .toArray();
}

function Tile({
  entry,
  selected,
  selecting,
  onToggle,
  onOpen,
}: {
  entry: FileEntry;
  selected: boolean;
  selecting: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const t = useT();
  const name = useDisplayName(entry);
  return (
    <li className="group relative">
      <button
        type="button"
        onClick={selecting ? onToggle : onOpen}
        aria-label={`${t("files.open")}: ${name}`}
        className="block w-full overflow-hidden rounded-md focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <FileThumb
          entry={entry}
          className={cn(
            "aspect-square w-full transition-transform duration-(--motion-fast) ease-(--ease-out)",
            selected && "scale-[0.88] rounded-md",
          )}
        />
      </button>
      <button
        type="button"
        role="checkbox"
        aria-checked={selected}
        aria-label={t("files.select", { name })}
        onClick={onToggle}
        className={cn(
          "absolute top-1.5 left-1.5 grid size-5 place-items-center rounded-full border-2 transition-opacity duration-(--motion-fast)",
          selected
            ? "border-primary bg-primary text-primary-foreground"
            : "border-card bg-scrim/30 text-transparent",
          !selecting && !selected && "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
        )}
      >
        <Check aria-hidden="true" className="size-3" strokeWidth={3} />
      </button>
    </li>
  );
}

export function PhotosScreen() {
  const t = useT();
  const fmt = useFormatter();
  const locale = useLocale();
  const { data, loading } = useLive("photos", loadMedia, [], { tables: ["files"], throttleMs: 1000 });
  const [videosOnly, setVideosOnly] = useState(false);
  const [limit, setLimit] = useState(STEP);
  const [viewing, setViewing] = useState<number | null>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const actions = useFileActions();

  const items = videosOnly ? data.filter((f) => f.kind === "video") : data;
  const months = groupByMonth(items, site.i18n.timeZone);
  const flat = months.flatMap((m) => m.items);
  const selection = useSelection(flat);

  // Render month by month as you scroll: cut the list at `limit` tiles.
  const visible: typeof months = [];
  for (let i = 0, budget = limit; i < months.length && budget > 0; i += 1) {
    const m = months[i];
    if (!m) break;
    const slice = m.items.slice(0, budget);
    budget -= slice.length;
    visible.push({ ...m, items: slice });
  }
  const indexOf = new Map(flat.map((f, i) => [f.id, i]));
  const years = [...new Set(months.map((m) => m.year))];
  const [openYear, setOpenYear] = useState<number | null>(null);
  const shownYear = openYear ?? years[0] ?? null;
  // "Today" is only known in the browser (0 on the server): memories appear after hydration.
  const now = useNow();
  const memories = now && !videosOnly ? onThisDay(items, now, site.i18n.timeZone) : [];

  const more = flat.length > limit;
  useEffect(() => {
    if (!more) return;
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setLimit((l) => l + STEP);
      },
      { rootMargin: "800px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [more, limit]);

  const jumpTo = (target: { year: number; key?: string }) => {
    setOpenYear(target.year);
    const first = months.find((m) => (target.key ? m.key === target.key : m.year === target.year));
    if (!first) return;
    const before = months.slice(0, months.indexOf(first) + 1).reduce((n, m) => n + m.items.length, 0);
    if (before > limit) setLimit(before + STEP);
    requestAnimationFrame(() =>
      document.getElementById(`month-${first.key}`)?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };

  return (
    <div className="mx-auto max-w-7xl">
      <ScreenHeader
        title={t("photos.title")}
        sub={t("photos.sub")}
        actions={
          <Button
            variant={videosOnly ? "secondary" : "outline"}
            size="sm"
            aria-pressed={videosOnly}
            onClick={() => setVideosOnly((v) => !v)}
          >
            <Video aria-hidden="true" />
            {t("photos.videos")}
          </Button>
        }
      />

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
        <div role="status" aria-label={t("app.loading")} className="grid gap-6">
          {[0, 1].map((g) => (
            <div key={g} className="grid gap-3">
              <Skeleton className="h-[1lh] w-40 text-lg" />
              <div className="grid grid-cols-3 gap-1 sm:grid-cols-5 lg:grid-cols-8">
                {Array.from({ length: 16 }, (_, i) => (
                  <Skeleton key={i} className="aspect-square rounded-md" />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          art={<EmptyBox className="text-muted-foreground" />}
          title={t("photos.empty")}
          body={t("overview.emptyBody")}
          action={
            <ButtonLink href={localeHref(locale, ROUTES.upload)}>
              <CloudUpload aria-hidden="true" />
              {t("overview.addPhone")}
            </ButtonLink>
          }
        />
      ) : (
        <>
          {memories.length > 0 ? (
            <section aria-labelledby="memories-h" className="mb-8">
              <h2 id="memories-h" className="mb-3 flex items-center gap-2 font-heading text-lg font-semibold">
                <Sparkles aria-hidden="true" className="size-5 text-primary" />
                {t("photos.memories")}
              </h2>
              <ul className="-mx-4 flex snap-x [scrollbar-width:none] gap-3 overflow-x-auto px-4 pb-1">
                {memories.map((m) => {
                  const cover = m.items[0];
                  if (!cover) return null;
                  return (
                    <li key={m.years} className="w-40 shrink-0 snap-start sm:w-48">
                      <button
                        type="button"
                        onClick={() => setViewing(indexOf.get(cover.id) ?? 0)}
                        className="group grid w-full gap-1.5 text-left focus-visible:outline-none"
                      >
                        <span className="relative block overflow-hidden rounded-xl group-focus-visible:ring-3 group-focus-visible:ring-ring/50">
                          <FileThumb
                            entry={cover}
                            className="aspect-[4/5] w-full transition-transform duration-(--motion-base) ease-(--ease-out) group-hover:scale-[1.03] motion-reduce:transition-none"
                          />
                          <span className="absolute inset-x-0 bottom-0 bg-linear-to-t from-scrim/70 to-transparent p-2 pt-8 text-sm font-medium text-scrim-foreground">
                            {m.years === 1
                              ? t("photos.yearAgo")
                              : t("photos.yearsAgo", { count: fmt.number(m.years) })}
                          </span>
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {t("photos.count", { count: m.items.length })}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          {years.length > 1 ? (
            <nav
              aria-label={t("photos.scrubber")}
              className="-mx-4 mb-4 flex [scrollbar-width:none] gap-2 overflow-x-auto px-4 pb-1 sm:hidden"
            >
              {years.map((y) => (
                <button
                  key={y}
                  type="button"
                  aria-pressed={shownYear === y}
                  onClick={() => jumpTo({ year: y })}
                  className={cn(
                    "h-8 shrink-0 rounded-full border px-3 text-sm tabular-nums",
                    shownYear === y ? "border-primary bg-primary text-primary-foreground" : "bg-card",
                  )}
                >
                  {fmt.number(y, { useGrouping: false })}
                </button>
              ))}
            </nav>
          ) : null}
          <div className="flex gap-4">
            <div className="min-w-0 flex-1">
              {visible.map((m) => (
                <section
                  key={m.key}
                  id={`month-${m.key}`}
                  aria-labelledby={`h-${m.key}`}
                  // Months off screen skip layout and paint: smooth even with tens of thousands of photos.
                  className="mb-8 scroll-mt-20 [contain-intrinsic-size:auto_640px] [content-visibility:auto]"
                >
                  <h2
                    id={`h-${m.key}`}
                    className="sticky top-14 z-10 -mx-1 mb-2 bg-background/90 px-1 py-2 font-heading text-lg font-semibold backdrop-blur"
                  >
                    {fmt.date(Date.UTC(m.year, m.month - 1, 15), { month: "long", year: "numeric" })}
                    <span className="ml-2 text-sm font-normal text-muted-foreground">
                      {t("photos.count", {
                        count: months.find((x) => x.key === m.key)?.items.length ?? m.items.length,
                      })}
                    </span>
                  </h2>
                  <ul className="grid grid-cols-3 gap-1 sm:grid-cols-5 lg:grid-cols-8">
                    {m.items.map((entry) => (
                      <Tile
                        key={entry.id}
                        entry={entry}
                        selected={selection.selected.has(entry.id)}
                        selecting={selection.selected.size > 0}
                        onToggle={() => selection.toggle(entry.id)}
                        onOpen={() => setViewing(indexOf.get(entry.id) ?? 0)}
                      />
                    ))}
                  </ul>
                </section>
              ))}
              {more ? <div ref={sentinel} className="h-px" /> : null}
            </div>
            {months.length > 1 ? (
              <nav
                aria-label={t("photos.scrubber")}
                className="sticky top-20 hidden h-fit max-h-[75vh] w-20 shrink-0 overflow-y-auto sm:block"
              >
                <ul className="grid gap-0.5 text-right text-xs">
                  {years.map((y) => (
                    <li key={y}>
                      <button
                        type="button"
                        aria-expanded={shownYear === y}
                        onClick={() => jumpTo({ year: y })}
                        className={cn(
                          "w-full rounded px-1.5 py-1 tabular-nums hover:bg-muted hover:text-foreground",
                          shownYear === y ? "font-semibold text-foreground" : "text-muted-foreground",
                        )}
                      >
                        {fmt.number(y, { useGrouping: false })}
                      </button>
                      {shownYear === y ? (
                        <ul className="grid gap-0.5 pb-1">
                          {months
                            .filter((m) => m.year === y)
                            .map((m) => (
                              <li key={m.key}>
                                <button
                                  type="button"
                                  onClick={() => jumpTo({ year: y, key: m.key })}
                                  className="w-full rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                                >
                                  {fmt.date(Date.UTC(m.year, m.month - 1, 15), { month: "short" })}
                                </button>
                              </li>
                            ))}
                        </ul>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </nav>
            ) : null}
          </div>
        </>
      )}

      <FileViewer
        items={flat}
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
