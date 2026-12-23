"use client";

import { ChevronsUpDown, Star } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from "react";
import type { MenuAnchor } from "@/components/ui/action-menu";
import type { FileEntry, MonthGroup } from "@/features/library";
import { useMedia } from "@/hooks/use-media";
import { useFormatter, useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import {
  layoutTimeline,
  sectionAt,
  visibleMonths,
  type TimelineLayout,
  type VisibleMonth,
} from "../timeline";
import type { Selection } from "../use-selection";
import { useItemEvents } from "./file-list";
import { FileThumb, VideoMark } from "./file-thumb";
import { SelectMark } from "./select-mark";

/** The drawn part only changes after this much scrolling; a margin covers the rest. */
const STEP = 160;
const MARGIN = 720;

/** "March 2026" */
export function useMonthLabel(): (
  month: { year: number; month: number },
  style?: "long" | "short",
) => string {
  const fmt = useFormatter();
  return (m, style = "long") =>
    fmt.date(Date.UTC(m.year, m.month - 1, 15), { month: style, year: "numeric" });
}

/** Distance of an element's top from the top of the page. */
const pageTop = (el: HTMLElement) => el.getBoundingClientRect().top + window.scrollY;

/**
 * Every photo, month by month, with only the rows near the screen in the
 * page: 200 photos and 200,000 scroll the same.
 */
export function PhotoTimeline({
  months,
  selection,
  onOpen,
  onMenu,
  jumpRef,
}: {
  months: readonly MonthGroup<FileEntry>[];
  selection: Selection;
  onOpen: (entry: FileEntry) => void;
  onMenu: (entry: FileEntry, anchor: MenuAnchor) => void;
  /** Filled in with a function that scrolls to a month. */
  jumpRef: RefObject<((key: string) => void) | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [view, setView] = useState({ from: -MARGIN, to: 1600 });
  const touch = useMedia("(pointer: coarse)");
  const phone = width < 640;
  const layout = layoutTimeline(months, width, phone ? { minTile: 112, gap: 4 } : { minTile: 164, gap: 10 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const update = () => {
      const el = ref.current;
      if (!el) return;
      const at = Math.floor(-el.getBoundingClientRect().top / STEP) * STEP;
      const from = at - MARGIN;
      const to = at + STEP + window.innerHeight + MARGIN;
      setView((v) => (v.from === from && v.to === to ? v : { from, to }));
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  useEffect(() => {
    jumpRef.current = (key) => {
      const el = ref.current;
      const target = layout.sections.find((s) => s.key === key);
      if (el && target)
        window.scrollTo({ top: pageTop(el) + target.top - (phone ? 60 : 84), behavior: "instant" });
    };
  });

  return (
    <div ref={ref} className="relative max-md:mx-4" style={{ height: width ? layout.height : "100dvh" }}>
      {width
        ? visibleMonths(layout, view.from, view.to).map((m) => (
            <Month
              key={m.section.key}
              month={m}
              layout={layout}
              selection={selection}
              touch={touch}
              onOpen={onOpen}
              onMenu={onMenu}
            />
          ))
        : null}
      {width && layout.height > 3000 ? <Scrubber timeline={ref} layout={layout} /> : null}
    </div>
  );
}

function Month({
  month: { section, items, offset },
  layout,
  selection,
  touch,
  onOpen,
  onMenu,
}: {
  month: VisibleMonth<FileEntry>;
  layout: TimelineLayout<FileEntry>;
  selection: Selection;
  /** No hover here: the marks appear only once something is selected. */
  touch: boolean;
  onOpen: (entry: FileEntry) => void;
  onMenu: (entry: FileEntry, anchor: MenuAnchor) => void;
}) {
  const t = useT();
  const label = useMonthLabel()(section);
  const selecting = selection.ids.size > 0;
  const whole = selecting && section.items.every((f) => selection.ids.has(f.id));
  return (
    <section
      aria-labelledby={`month-${section.key}`}
      className="absolute inset-x-0 [contain:layout_style]"
      style={{ top: section.top, height: section.height }}
    >
      {/* A label that floats over the photos, so there is no bar to paint behind it. */}
      <div className="group/month pointer-events-none sticky top-[calc(var(--safe-t)+3.75rem)] z-10 flex h-12 items-center gap-1 md:top-(--bar-h)">
        <div className="pointer-events-auto flex h-9 items-center gap-2.5 rounded-(--control-radius) bg-card pr-1.5 pl-3 shadow-(--shadow-control)">
          <h2 id={`month-${section.key}`} className="text-sm font-bold">
            {label}
          </h2>
          <p className="rounded-md bg-tint px-2 py-0.5 text-xs font-semibold text-foreground nums">
            {t("photos.count", { count: section.items.length })}
          </p>
        </div>
        <SelectMark
          selected={whole}
          label={t("files.select", { name: label })}
          onToggle={() => selection.toggleGroup(section.items.map((f) => f.id))}
          className={cn(
            "pointer-events-auto rounded-(--control-radius) bg-card shadow-(--shadow-control) max-md:ml-auto",
            !selecting &&
              "opacity-0 group-hover/month:opacity-100 focus-visible:opacity-100 pointer-coarse:hidden",
          )}
        />
      </div>
      <ul
        className="absolute inset-x-0 grid"
        style={{
          top: offset,
          gap: layout.gap,
          gridTemplateColumns: `repeat(${String(layout.columns)}, minmax(0, 1fr))`,
        }}
      >
        {items.map((entry) => (
          <Tile
            key={entry.id}
            entry={entry}
            selection={selection}
            touch={touch}
            onOpen={onOpen}
            onMenu={onMenu}
          />
        ))}
      </ul>
    </section>
  );
}

/**
 * Its props stay the same while the page scrolls, so a tile that is already
 * there costs nothing when its neighbours come and go.
 */
function Tile({
  entry,
  selection,
  touch,
  onOpen,
  onMenu,
}: {
  entry: FileEntry;
  selection: Selection;
  touch: boolean;
  onOpen: (entry: FileEntry) => void;
  onMenu: (entry: FileEntry, anchor: MenuAnchor) => void;
}) {
  const t = useT();
  const selected = selection.ids.has(entry.id);
  const selecting = selection.ids.size > 0;
  const onToggle = (range?: boolean) => selection.toggle(entry.id, range);
  const { item, press } = useItemEvents({
    selecting,
    onToggle,
    onOpen: () => onOpen(entry),
    onMenu: (anchor) => onMenu(entry, anchor),
  });
  return (
    <li
      {...item}
      className={cn("group relative aspect-square rounded-md md:rounded-xl", selected && "bg-tint")}
    >
      <button
        type="button"
        {...press}
        aria-label={`${t("files.open")}: ${entry.name}`}
        className={cn(
          "absolute inset-0 overflow-hidden rounded-md outline-none focus-visible:z-1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background md:rounded-xl",
          "transition-[scale] duration-(--motion-base) ease-(--ease-ui)",
          selected ? "scale-[0.88] ring-3 ring-primary" : "md:group-hover:scale-[1.025]",
        )}
      >
        <FileThumb entry={entry} near className="size-full" />
        <VideoMark entry={entry} />
        {/* An album also holds documents: their icon alone doesn't say which one it is. */}
        {entry.kind === "photo" || entry.kind === "video" ? null : (
          <span
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 line-clamp-2 bg-card/90 px-2 py-1 text-left text-[0.6875rem] leading-snug font-semibold break-words text-foreground md:text-xs"
          >
            {entry.name}
          </span>
        )}
        {entry.favorite ? (
          <Star
            aria-hidden="true"
            className="absolute bottom-2 left-2 size-4 fill-scrim-foreground text-scrim-foreground drop-shadow-sm"
          />
        ) : null}
      </button>
      {selecting || !touch ? (
        <SelectMark
          selected={selected}
          label={t("files.select", { name: entry.name })}
          onToggle={onToggle}
          onPicture
          className={cn(
            "absolute top-0 left-0 md:top-1 md:left-1",
            !selecting && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
          )}
        />
      ) : null}
    </li>
  );
}

/**
 * The handle at the right edge: drag it to fly through the years. It moves
 * with the page, straight in the DOM, so scrolling never renders React.
 * For the keyboard there is the list of months in the toolbar.
 */
function Scrubber({
  timeline,
  layout,
}: {
  timeline: RefObject<HTMLDivElement | null>;
  layout: TimelineLayout<FileEntry>;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const grab = useRef<number | null>(null);
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const label = useMonthLabel();

  const wake = () => {
    const el = rail.current;
    if (!el) return;
    el.dataset.awake = "";
    clearTimeout(idle.current);
    idle.current = setTimeout(() => {
      if (grab.current === null) delete el.dataset.awake;
    }, 1400);
  };
  const place = useEffectEvent((scrolled: boolean) => {
    const el = timeline.current;
    if (!el || !rail.current || !handle.current) return;
    const range = layout.height - window.innerHeight;
    const at = Math.min(1, Math.max(0, -el.getBoundingClientRect().top / Math.max(1, range)));
    const room = rail.current.clientHeight - handle.current.clientHeight;
    handle.current.style.transform = `translateY(${String(at * room)}px)`;
    if (scrolled) wake();
    if (grab.current === null) return;
    const month = sectionAt(layout, at * range + 60);
    if (bubble.current && month) bubble.current.textContent = label(month, "short");
  });

  useEffect(() => {
    place(false);
    const handler = () => place(true);
    window.addEventListener("scroll", handler, { passive: true });
    return () => {
      window.removeEventListener("scroll", handler);
      clearTimeout(idle.current);
    };
  }, []);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = e.clientY - e.currentTarget.getBoundingClientRect().top;
    if (rail.current) rail.current.dataset.grabbed = "";
    navigator.vibrate?.(8);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const el = timeline.current;
    if (grab.current === null || !rail.current || !el) return;
    const box = rail.current.getBoundingClientRect();
    const room = box.height - e.currentTarget.clientHeight;
    const at = Math.min(1, Math.max(0, (e.clientY - box.top - grab.current) / Math.max(1, room)));
    window.scrollTo({ top: pageTop(el) + at * (layout.height - window.innerHeight), behavior: "instant" });
  };
  const up = () => {
    grab.current = null;
    if (rail.current) delete rail.current.dataset.grabbed;
    wake();
  };

  return (
    <div
      ref={rail}
      aria-hidden="true"
      className="group/rail pointer-events-none fixed top-[calc(var(--safe-t)+4rem)] right-0 bottom-[calc(var(--tabs-h)+var(--safe-b)+var(--dock-h,0px)+0.75rem)] z-20 w-10 md:top-[calc(var(--bar-h)+0.75rem)] md:bottom-3"
    >
      <div
        ref={handle}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        className="absolute top-0 right-0 flex h-12 w-10 cursor-grab touch-none items-center justify-end opacity-0 transition-opacity duration-(--motion-base) group-data-awake/rail:pointer-events-auto group-data-awake/rail:opacity-100 group-data-grabbed/rail:cursor-grabbing"
      >
        <span
          ref={bubble}
          className="absolute right-12 rounded-(--control-radius) bg-foreground px-3.5 py-2 text-sm font-medium whitespace-nowrap text-background nums opacity-0 transition-opacity duration-(--motion-fast) group-data-grabbed/rail:opacity-100"
        />
        <span className="grid h-12 w-7 place-items-center rounded-l-full bg-popover text-muted-foreground shadow-(--shadow-overlay)">
          <ChevronsUpDown className="size-4" />
        </span>
      </div>
    </div>
  );
}
