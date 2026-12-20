"use client";

import {
  ChevronRight,
  CloudUpload,
  DatabaseBackup,
  HardDrive,
  Link2,
  LockKeyhole,
  Search,
  Smartphone,
  Star,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/app/empty-state";
import { IconTile, toneAt, type Tone } from "@/components/app/icon-tile";
import { ListGroup, ListRow } from "@/components/app/list-group";
import { Screen } from "@/components/app/screen";
import { ChestScene } from "@/components/illustrations/chest-scene";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { Skeleton } from "@/components/ui/skeleton";
import { ROUTES } from "@/config/routes";
import {
  BiggestFiles,
  FileThumb,
  KindStats,
  StorageCard,
  storageReport,
  useDisplayName,
  VideoMark,
  type StorageReport,
} from "@/features/files";
import {
  getMeta,
  libraryDb,
  META,
  useLive,
  type ActivityEntry,
  type FileEntry,
  type Source,
  sourceLabel,
} from "@/features/library";
import { BackupStatus, BackupStatusSkeleton, type BackupHealth } from "@/features/uploader";
import { useNow, useRelativeTime } from "@/hooks/use-relative-time";
import { useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { cn } from "@/lib/utils";
import { ActivityList } from "./activity";
import { openPalette } from "./command-palette-host";

const PHONE_REMINDER_DAYS = 7;
const RECENT = 12;
/** What fits the desktop's grid of 6 by 2 with one double tile. */
const RECENT_DESKTOP = 9;
const ACTIVITY = 5;
const BIGGEST = 5;

interface Overview {
  report: StorageReport;
  sources: Source[];
  recent: FileEntry[];
  activity: ActivityEntry[];
  health: BackupHealth;
  indexAt: number | null;
  lastPhone: number | null;
}

const EMPTY: Overview = {
  report: storageReport([]),
  sources: [],
  recent: [],
  activity: [],
  health: { waiting: 0, failed: 0, lastFinishedAt: null },
  indexAt: null,
  lastPhone: null,
};

async function loadOverview(): Promise<Overview> {
  const db = libraryDb();
  const [files, sources, indexAt, lastPhone, activity] = await Promise.all([
    db.files.toArray(),
    db.sources.filter((s) => s.kind !== "vault" && !s.removedAt).toArray(),
    getMeta<number>(META.lastBackupAt),
    getMeta<number>(META.lastPhoneBackupAt),
    // Failed uploads are the status card's news; here they would push out everything else.
    db.activity
      .orderBy("at")
      .reverse()
      .filter((a) => a.kind !== "error")
      .limit(ACTIVITY)
      .toArray(),
  ]);
  const health: BackupHealth = { waiting: 0, failed: 0, lastFinishedAt: null };
  await db.queue.each((q) => {
    if (q.state === "failed") health.failed += 1;
    else if (q.state !== "done" && q.state !== "skipped") health.waiting += 1;
  });
  const recent = files
    .filter((f) => !f.trashedAt && !f.vault)
    .sort((a, b) => b.uploadedAt - a.uploadedAt)
    .slice(0, RECENT);
  return {
    report: storageReport(files, BIGGEST),
    sources: sources.sort((a, b) => a.createdAt - b.createdAt),
    recent,
    activity,
    health: { ...health, lastFinishedAt: recent[0]?.uploadedAt ?? null },
    indexAt: indexAt ?? null,
    lastPhone: lastPhone ?? null,
  };
}

/** Opens the file on the Files screen, in its own folder. */
function RecentTile({ entry, index }: { entry: FileEntry; index: number }) {
  const locale = useLocale();
  const name = useDisplayName(entry);
  const picture = entry.kind === "photo" || entry.kind === "video";
  const search = new URLSearchParams({
    source: entry.sourceId,
    path: entry.path.split("/").slice(0, -1).join("/"),
    open: entry.id,
  });
  return (
    <li className={RECENT_CELL(index)}>
      <Link
        href={`${localeHref(locale, ROUTES.files)}?${search.toString()}` as Route}
        className="group/tile relative block size-full overflow-hidden rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card md:rounded-xl"
      >
        <FileThumb
          entry={entry}
          className={cn(
            "size-full transition-[scale] duration-(--motion-slow) ease-(--ease-ui) md:group-hover/tile:scale-106",
            !picture && "pb-6 max-md:bg-card",
          )}
        />
        <VideoMark entry={entry} />
        <span
          className={cn(
            picture
              ? "sr-only"
              : "absolute inset-x-0 bottom-0 truncate px-2.5 pb-2.5 text-center text-xs font-medium",
          )}
        >
          {name}
        </span>
      </Link>
    </li>
  );
}

/** Phone: a rail of tall cards. Desktop: one big picture with eight around it. */
const RECENT_CELL = (index: number) =>
  cn(
    "h-42 w-34 shrink-0 snap-start md:size-auto",
    index === 0 ? "md:col-span-2 md:row-span-2" : "md:aspect-square",
    index >= RECENT_DESKTOP && "md:hidden",
  );

/** The three newest pictures as a small pile beside the status. */
function PhotoStack({ photos }: { photos: readonly FileEntry[] }) {
  const [a, b, c] = photos;
  if (!a || !b || !c) return null;
  const photo =
    "absolute overflow-hidden rounded-2xl border-3 border-card bg-card shadow-(--shadow-overlay) transition-[rotate,translate] duration-(--motion-slow) ease-(--ease-ui) md:rounded-3xl md:border-5";
  return (
    <div
      aria-hidden="true"
      className="relative -mr-4 h-32 w-28 shrink-0 md:mr-4 md:h-60 md:w-64 md:max-lg:scale-90 lg:max-xl:-mr-10 lg:max-xl:scale-75"
    >
      <span
        className={cn(
          photo,
          "top-5 left-0 h-24 w-18 -rotate-9 group-hover/hero:-rotate-13 md:top-7 md:h-46 md:w-36",
        )}
      >
        <FileThumb entry={b} className="size-full" />
      </span>
      <span
        className={cn(
          photo,
          "top-6 right-0 h-24 w-18 rotate-10 group-hover/hero:rotate-14 md:top-8 md:h-46 md:w-36",
        )}
      >
        <FileThumb entry={c} className="size-full" />
      </span>
      <span
        className={cn(
          photo,
          "top-1 left-1/2 h-27 w-20 -translate-x-1/2 rotate-1 group-hover/hero:-translate-y-1.5 md:h-52 md:w-40",
        )}
      >
        <FileThumb entry={a} className="size-full" />
      </span>
    </div>
  );
}

function Shortcut({
  icon,
  tone,
  label,
  href,
}: {
  icon: LucideIcon;
  tone: Tone;
  label: string;
  href: string;
}) {
  return (
    <li>
      <Link
        href={href as Route}
        className="grid justify-items-center gap-2 rounded-2xl py-1 text-xs font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-95"
      >
        <IconTile icon={icon} tone={tone} className="size-13 rounded-xl" iconClassName="size-5.5" />
        <span className="max-w-full truncate">{label}</span>
      </Link>
    </li>
  );
}

function SourceRow({ source, index }: { source: Source; index: number }) {
  const t = useT();
  const locale = useLocale();
  const ago = useRelativeTime();
  return (
    <ListRow
      icon={source.kind === "device" ? Smartphone : HardDrive}
      tone={toneAt(index)}
      title={sourceLabel(source, t)}
      {...(source.kind === "folder"
        ? {
            sub: source.lastScanAt
              ? t("upload.source.lastScan", { when: ago(source.lastScanAt) })
              : t("upload.source.neverScanned"),
          }
        : {})}
      href={`${localeHref(locale, ROUTES.files)}?${new URLSearchParams({ source: source.id }).toString()}`}
    />
  );
}

export function OverviewScreen() {
  const t = useT();
  const locale = useLocale();
  const ago = useRelativeTime();
  const { data, loading } = useLive("overview", loadOverview, EMPTY, {
    tables: ["files", "sources", "queue", "meta", "activity"],
    throttleMs: 1500,
    keep: true,
  });
  const empty = !loading && data.report.files === 0 && data.health.waiting === 0;
  const now = useNow();
  const phoneDays =
    data.lastPhone && now && data.sources.some((s) => s.kind === "device")
      ? Math.floor((now - data.lastPhone) / 86_400_000)
      : 0;
  const to = (route: (typeof ROUTES)[keyof typeof ROUTES]) => localeHref(locale, route);
  const pictures = data.recent.filter((f) => f.kind === "photo" || f.kind === "video");

  return (
    <Screen
      title={t("app.home")}
      width="wide"
      actions={
        <>
          <Button
            variant="outline"
            size="icon"
            onClick={openPalette}
            aria-label={t("palette.open")}
            className="md:hidden"
          >
            <Search aria-hidden="true" className="size-5" />
          </Button>
          {empty ? null : (
            <ButtonLink href={to(ROUTES.upload)} className="max-md:hidden">
              <CloudUpload aria-hidden="true" />
              {t("overview.phoneReminderCta")}
            </ButtonLink>
          )}
        </>
      }
    >
      {empty ? (
        <EmptyState
          art={<ChestScene className="w-full" />}
          title={t("overview.emptyTitle")}
          body={t("overview.emptyBody")}
          action={
            <ButtonLink href={to(ROUTES.upload)} size="lg">
              <CloudUpload aria-hidden="true" />
              {t("overview.startBackup")}
            </ButtonLink>
          }
        />
      ) : (
        <div className="grid gap-4 md:gap-5 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-7">
            {loading ? (
              <BackupStatusSkeleton tall />
            ) : (
              <BackupStatus
                sources={data.sources}
                health={data.health}
                href={to(ROUTES.upload)}
                art={<PhotoStack photos={pictures} />}
              />
            )}
          </div>
          <div className="min-w-0 max-lg:order-4 lg:col-span-5">
            <StorageCard report={data.report} loading={loading} />
          </div>
          {phoneDays >= PHONE_REMINDER_DAYS ? (
            <div className="flex items-center gap-3 rounded-3xl bg-tone-3 p-3 pl-4 lg:col-span-12">
              <Smartphone aria-hidden="true" className="size-5 shrink-0 text-ink-3" />
              <p className="flex-1 text-sm font-medium text-pretty">
                {t("overview.phoneReminder", { count: phoneDays })}
              </p>
              <ButtonLink href={to(ROUTES.upload)} size="sm">
                {t("overview.phoneReminderCta")}
              </ButtonLink>
            </div>
          ) : null}
          <div className="max-lg:order-1 lg:col-span-12">
            <KindStats report={data.report} loading={loading} />
          </div>
          <nav
            aria-label={t("overview.shortcuts")}
            className="order-3 rounded-3xl bg-card p-4 shadow-(--shadow-card) md:hidden"
          >
            <ul className="grid grid-cols-4 gap-2">
              <Shortcut icon={LockKeyhole} tone={4} label={t("app.vault")} href={to(ROUTES.vault)} />
              <Shortcut icon={Link2} tone={2} label={t("app.shares")} href={to(ROUTES.shares)} />
              <Shortcut
                icon={Star}
                tone={3}
                label={t("files.favorites")}
                href={`${to(ROUTES.files)}?show=favorites`}
              />
              <Shortcut icon={Trash2} tone={5} label={t("app.trash")} href={to(ROUTES.trash)} />
            </ul>
          </nav>
          <section
            aria-labelledby="recent-h"
            className="min-w-0 max-lg:order-2 md:rounded-3xl md:bg-card md:p-6 md:shadow-(--shadow-card) lg:col-span-8"
          >
            <div className="mb-3 flex min-h-8 items-center justify-between max-md:px-1 md:mb-4">
              <h2 id="recent-h" className="text-[1.0625rem] font-bold">
                {t("overview.recent")}
              </h2>
              <Link
                href={to(ROUTES.files)}
                className="-mr-2 flex min-h-9 items-center rounded-(--control-radius) px-2 text-[0.8125rem] font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t("overview.seeAll")}
                <ChevronRight aria-hidden="true" className="size-4" />
              </Link>
            </div>
            <ul className="-mx-4 no-scrollbar flex snap-x scroll-px-4 gap-3 overflow-x-auto overscroll-x-contain px-4 md:mx-0 md:grid md:grid-cols-6 md:overflow-visible md:px-0">
              {loading
                ? Array.from({ length: RECENT_DESKTOP }, (_, i) => (
                    <li key={i} className={RECENT_CELL(i)}>
                      <Skeleton className="size-full rounded-2xl md:aspect-square md:rounded-xl" />
                    </li>
                  ))
                : data.recent.map((f, i) => <RecentTile key={f.id} entry={f} index={i} />)}
            </ul>
          </section>
          <section
            aria-labelledby="activity-h"
            className="min-w-0 rounded-3xl bg-card p-5 shadow-(--shadow-card) max-lg:order-6 md:p-6 lg:col-span-4"
          >
            <h2 id="activity-h" className="mb-4 text-[1.0625rem] font-bold">
              {t("settings.activity")}
            </h2>
            {loading ? (
              <Skeleton className="h-40 w-full rounded-2xl" />
            ) : (
              <ActivityList entries={data.activity} />
            )}
          </section>
          <div className="min-w-0 empty:hidden max-lg:order-7 max-md:pt-2 md:pt-3 lg:col-span-7">
            <BiggestFiles files={data.report.largest} />
          </div>
          {data.sources.length ? (
            <div className="min-w-0 max-lg:order-5 max-md:py-2 md:pt-3 lg:col-span-5">
              <ListGroup title={t("overview.sources")}>
                {data.sources.map((s, i) => (
                  <SourceRow key={s.id} source={s} index={i} />
                ))}
                <ListRow
                  icon={DatabaseBackup}
                  title={t("overview.index")}
                  sub={
                    data.indexAt
                      ? t("settings.lastIndex", { when: ago(data.indexAt) })
                      : t("overview.indexNever")
                  }
                  href={to(ROUTES.settings)}
                />
              </ListGroup>
            </div>
          ) : null}
        </div>
      )}
    </Screen>
  );
}
