import type { MonthGroup } from "@/features/library";

/** Where every month of the photo timeline sits, in pixels from its top. Pure, for tests. */
export interface TimelineSection<T> extends MonthGroup<T> {
  top: number;
  height: number;
  rows: number;
}

export interface TimelineLayout<T> {
  sections: TimelineSection<T>[];
  height: number;
  columns: number;
  gap: number;
  /** Height of a row of photos including the gap under it. */
  step: number;
}

export const MONTH_HEADER = 48;
const MONTH_SPACE = 24;

export function layoutTimeline<T>(
  months: readonly MonthGroup<T>[],
  width: number,
  { minTile, gap }: { minTile: number; gap: number },
): TimelineLayout<T> {
  const columns = Math.max(3, Math.floor((width + gap) / (minTile + gap)));
  const step = Math.max(1, (width - gap * (columns - 1)) / columns) + gap;
  let top = 0;
  const sections = months.map((m) => {
    const rows = Math.ceil(m.items.length / columns);
    const height = MONTH_HEADER + rows * step - gap + MONTH_SPACE;
    const section = { ...m, top, height, rows };
    top += height;
    return section;
  });
  return { sections, height: top, columns, gap, step };
}

/** The month at a distance from the top (the first or last one outside the timeline). */
export function sectionAt<T>(layout: TimelineLayout<T>, y: number): TimelineSection<T> | undefined {
  const { sections } = layout;
  let low = 0;
  let high = sections.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((sections[middle]?.top ?? 0) <= y) low = middle;
    else high = middle - 1;
  }
  return sections[low];
}

export interface VisibleMonth<T> {
  section: TimelineSection<T>;
  /** Index in `section.items` of the first photo to draw. */
  start: number;
  items: T[];
  /** Where the first drawn row sits inside the section. */
  offset: number;
}

/** Only the rows between two distances from the top: what a screen can show, plus a margin. */
export function visibleMonths<T>(layout: TimelineLayout<T>, from: number, to: number): VisibleMonth<T>[] {
  const first = sectionAt(layout, from);
  if (!first) return [];
  const out: VisibleMonth<T>[] = [];
  for (let i = layout.sections.indexOf(first); i < layout.sections.length; i += 1) {
    const section = layout.sections[i];
    if (!section || section.top > to) break;
    const body = section.top + MONTH_HEADER;
    const firstRow = Math.min(section.rows, Math.max(0, Math.floor((from - body) / layout.step)));
    const lastRow = Math.min(section.rows, Math.max(0, Math.ceil((to - body) / layout.step)));
    const start = firstRow * layout.columns;
    out.push({
      section,
      start,
      items: section.items.slice(start, lastRow * layout.columns),
      offset: MONTH_HEADER + firstRow * layout.step,
    });
  }
  return out;
}
