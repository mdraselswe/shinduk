"use client";

import { ChevronRight, Clapperboard, FileText, Images, Shapes, Trash2, type LucideIcon } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useState, type CSSProperties } from "react";
import type { Tone } from "@/components/app/icon-tile";
import { ListGroup, ListRow } from "@/components/app/list-group";
import { Skeleton } from "@/components/ui/skeleton";
import { ROUTES } from "@/config/routes";
import { formatBytes, type FileEntry, type FileKind } from "@/features/library";
import { useFormatter, useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { cn } from "@/lib/utils";
import type { StorageReport } from "../storage";
import { useFileActions } from "./file-actions";
import { useEntryActions } from "./file-menu";
import { FileThumb, useDisplayName } from "./file-thumb";
import { FileViewer } from "./file-viewer";

const KIND_COLOUR: Record<FileKind, string> = {
  photo: "bg-chart-1",
  video: "bg-chart-2",
  audio: "bg-chart-4",
  document: "bg-chart-3",
  archive: "bg-chart-5",
  other: "bg-muted-foreground",
};

/** The same colours as strokes, for the ring. */
const KIND_STROKE: Record<FileKind, string> = {
  photo: "stroke-chart-1",
  video: "stroke-chart-2",
  audio: "stroke-chart-4",
  document: "stroke-chart-3",
  archive: "stroke-chart-5",
  other: "stroke-muted-foreground",
};

interface Part {
  key: string;
  label: string;
  bytes: number;
  colour: string;
  stroke: string;
}

/** Shares of a ring of length 100, each at least a visible sliver, with a gap between them. */
function arcs(parts: readonly Part[]): { part: Part; length: number; start: number }[] {
  const total = parts.reduce((n, p) => n + p.bytes, 0);
  if (total <= 0) return [];
  const gap = parts.length > 1 ? 1.2 : 0;
  const weights = parts.map((p) => Math.max(0.015, p.bytes / total));
  const sum = weights.reduce((n, w) => n + w, 0);
  const room = 100 - gap * parts.length;
  let start = 0;
  return parts.map((part, i) => {
    const length = ((weights[i] ?? 0) / sum) * room;
    const arc = { part, length, start };
    start += length + gap;
    return arc;
  });
}

/** How much is kept in Telegram, and of what. Nothing is deleted from here. */
export function StorageCard({ report, loading }: { report: StorageReport; loading: boolean }) {
  const t = useT();
  const fmt = useFormatter();
  const locale = useLocale();
  const total = report.byKind.reduce((n, k) => n + k.bytes, 0) + report.vault.bytes;
  const parts: Part[] = [
    ...report.byKind.map((k) => ({
      key: k.kind,
      label: t(`files.kind.${k.kind}`),
      bytes: k.bytes,
      colour: KIND_COLOUR[k.kind],
      stroke: KIND_STROKE[k.kind],
    })),
    ...(report.vault.files > 0
      ? [
          {
            key: "vault",
            label: t("app.vault"),
            bytes: report.vault.bytes,
            colour: "bg-foreground",
            stroke: "stroke-foreground",
          },
        ]
      : []),
  ];
  return (
    <section
      aria-labelledby="storage-h"
      className="flex h-full flex-col rounded-3xl bg-card p-5 shadow-(--shadow-card) md:p-6"
    >
      <h2 id="storage-h" className="text-[1.0625rem] font-bold">
        {t("storage.title")}
      </h2>
      <div className="flex flex-1 items-center gap-5 py-4 md:gap-7">
        <div className="relative size-32 shrink-0 md:size-40">
          {loading ? (
            <Skeleton className="size-full rounded-full" />
          ) : (
            <>
              <svg viewBox="0 0 40 40" aria-hidden="true" className="size-full -rotate-90">
                <circle cx="20" cy="20" r="15.9155" fill="none" strokeWidth="4.4" className="stroke-muted" />
                {arcs(parts).map(({ part, length, start }) => (
                  <circle
                    key={part.key}
                    cx="20"
                    cy="20"
                    r="15.9155"
                    fill="none"
                    strokeWidth="4.4"
                    strokeDasharray={`${String(length)} ${String(100 - length)}`}
                    strokeDashoffset={-start}
                    className={part.stroke}
                  />
                ))}
              </svg>
              <p className="absolute inset-0 grid place-content-center text-center nums">
                <span className="text-lg leading-tight font-bold tracking-[-0.035em] md:text-[1.375rem]">
                  {formatBytes(report.bytes)}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t("files.count", { count: report.files, n: fmt.number(report.files) })}
                </span>
              </p>
            </>
          )}
        </div>
        {loading ? (
          <Skeleton className="h-28 flex-1 rounded-xl" />
        ) : (
          <ul className="grid min-w-0 flex-1 gap-2.5 text-[0.8125rem] font-medium md:text-sm">
            {parts.map((p) => (
              <li key={p.key} className="grid gap-1.5">
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate">{p.label}</span>
                  <span className="shrink-0 text-muted-foreground nums">{formatBytes(p.bytes)}</span>
                </span>
                <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <span
                    className={cn("block h-full min-w-1.5 rounded-full", p.colour)}
                    style={{ width: `${String(total ? (p.bytes / total) * 100 : 0)}%` }}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {report.trash.files > 0 ? (
        <Link
          href={localeHref(locale, ROUTES.trash)}
          className="flex min-h-12 items-center gap-3 rounded-2xl bg-muted py-2 pr-3 pl-4 text-[0.8125rem] font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Trash2 aria-hidden="true" className="size-4.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{t("storage.trash")}</span>
          <span className="shrink-0 text-muted-foreground nums">
            {t("storage.trashSub", { count: report.trash.files, size: formatBytes(report.trash.bytes) })}
          </span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      ) : null}
    </section>
  );
}

const STATS = [
  { key: "photo", icon: Images, tone: 1 },
  { key: "video", icon: Clapperboard, tone: 2 },
  { key: "document", icon: FileText, tone: 3 },
  { key: "other", icon: Shapes, tone: 4 },
] as const satisfies readonly { key: FileKind; icon: LucideIcon; tone: Tone }[];

const GROUND = { 1: "bg-tone-1", 2: "bg-tone-2", 3: "bg-tone-3", 4: "bg-tone-4" } as const;
const INK = { 1: "text-ink-1", 2: "text-ink-2", 3: "text-ink-3", 4: "text-ink-4" } as const;

/** Photos, videos, documents and the rest: how many, how big, and a way to them. */
export function KindStats({ report, loading }: { report: StorageReport; loading: boolean }) {
  const t = useT();
  const fmt = useFormatter();
  const locale = useLocale();
  const of = (kind: FileKind) => report.byKind.find((k) => k.kind === kind) ?? { files: 0, bytes: 0 };
  return (
    <ul className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-5">
      {STATS.map(({ key, icon: Icon, tone }, i) => {
        const main = of(key);
        // "Other" here is everything that has no card of its own.
        const rest = key === "other" ? [of("audio"), of("archive")] : [];
        const files = rest.reduce((n, k) => n + k.files, main.files);
        const bytes = rest.reduce((n, k) => n + k.bytes, main.bytes);
        const query = key === "other" ? "" : `?show=${key}`;
        return (
          <li key={key} className="min-w-0 rise" style={{ "--i": i } as CSSProperties}>
            <Link
              href={
                (key === "photo"
                  ? localeHref(locale, ROUTES.photos)
                  : `${localeHref(locale, ROUTES.files)}${query}`) as Route
              }
              className={cn(
                "group/stat flex h-full items-center gap-3 rounded-3xl p-3.5 transition-[translate,box-shadow] duration-(--motion-base) ease-(--ease-ui) outline-none hover:shadow-(--shadow-card-hover) focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] md:grid md:gap-4 md:p-5 md:hover:-translate-y-1",
                GROUND[tone],
              )}
            >
              <span className="flex items-start justify-between gap-2">
                <span
                  className={cn(
                    "grid size-11 shrink-0 place-items-center rounded-full bg-card shadow-(--shadow-control) md:size-12",
                    INK[tone],
                  )}
                >
                  <Icon
                    aria-hidden="true"
                    className="size-5 transition-[scale] duration-(--motion-base) ease-(--ease-spring) group-hover/stat:scale-115"
                  />
                </span>
                {loading ? null : (
                  <span className="rounded-full bg-card px-2.5 py-1 text-xs font-semibold whitespace-nowrap nums shadow-(--shadow-control) max-lg:hidden">
                    {formatBytes(bytes)}
                  </span>
                )}
              </span>
              <span className="grid min-w-0">
                {loading ? (
                  <Skeleton className="h-7 w-14 rounded-lg bg-card md:h-9" />
                ) : (
                  <span className="truncate text-xl leading-tight font-bold tracking-[-0.035em] nums md:text-[2rem]">
                    {fmt.number(files)}
                  </span>
                )}
                <span className="truncate text-[0.8125rem] font-medium text-foreground/75 md:text-sm">
                  {t(`files.kind.${key}`)}
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function BigFile({ entry, onOpen }: { entry: FileEntry; onOpen: () => void }) {
  const name = useDisplayName(entry);
  return (
    <ListRow
      leading={<FileThumb entry={entry} className="size-11 shrink-0 rounded-lg" iconClassName="size-5" />}
      title={<span className="block truncate">{name}</span>}
      trailing={
        <span className="shrink-0 text-[0.8125rem] text-muted-foreground nums">
          {formatBytes(entry.size)}
        </span>
      }
      onClick={onOpen}
    />
  );
}

export function BiggestFiles({ files }: { files: readonly FileEntry[] }) {
  const t = useT();
  const actions = useFileActions();
  const toolsFor = useEntryActions(actions);
  const [viewing, setViewing] = useState<string | null>(null);
  if (files.length === 0) return null;
  return (
    <>
      <ListGroup title={t("storage.largest")}>
        {files.map((f) => (
          <BigFile key={f.id} entry={f} onOpen={() => setViewing(f.id)} />
        ))}
      </ListGroup>
      <FileViewer
        items={files}
        viewing={viewing}
        onView={setViewing}
        toolsFor={toolsFor}
        onDownload={(entry) => actions.download([entry])}
      />
      {actions.dialogs}
    </>
  );
}
