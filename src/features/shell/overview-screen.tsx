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
  StorageCard,
  storageReport,
  useDisplayName,
  type StorageReport,
} from "@/features/files";
import {
  getMeta,
  libraryDb,
  META,
  useLive,
  type FileEntry,
  type Source,
  sourceLabel,
} from "@/features/library";
import { BackupStatus, type BackupHealth } from "@/features/uploader";
import { useNow, useRelativeTime } from "@/hooks/use-relative-time";
import { useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { openPalette } from "./command-palette-host";

const PHONE_REMINDER_DAYS = 7;
const RECENT = 12;
const BIGGEST = 5;

interface Overview {
  report: StorageReport;
  sources: Source[];
  recent: FileEntry[];
  health: BackupHealth;
  indexAt: number | null;
  lastPhone: number | null;
}

const EMPTY: Overview = {
  report: storageReport([]),
  sources: [],
  recent: [],
  health: { waiting: 0, failed: 0, lastFinishedAt: null },
  indexAt: null,
  lastPhone: null,
};

async function loadOverview(): Promise<Overview> {
  const db = libraryDb();
  const [files, sources, indexAt, lastPhone] = await Promise.all([
    db.files.toArray(),
    db.sources.filter((s) => s.kind !== "vault").toArray(),
    getMeta<number>(META.lastBackupAt),
    getMeta<number>(META.lastPhoneBackupAt),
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
    health: { ...health, lastFinishedAt: recent[0]?.uploadedAt ?? null },
    indexAt: indexAt ?? null,
    lastPhone: lastPhone ?? null,
  };
}

/** Opens the file on the Files screen, in its own folder. */
function RecentTile({ entry }: { entry: FileEntry }) {
  const locale = useLocale();
  const name = useDisplayName(entry);
  const search = new URLSearchParams({
    source: entry.sourceId,
    path: entry.path.split("/").slice(0, -1).join("/"),
    open: entry.id,
  });
  return (
    <li className="w-26 shrink-0 snap-start md:w-auto">
      <Link
        href={`${localeHref(locale, ROUTES.files)}?${search.toString()}` as Route}
        className="block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <FileThumb entry={entry} className="aspect-square w-full rounded-xl" />
        <span className="mt-1.5 block truncate text-xs text-muted-foreground">{name}</span>
      </Link>
    </li>
  );
}

function Shortcut({ icon: Icon, label, href }: { icon: LucideIcon; label: string; href: string }) {
  return (
    <li>
      <Link
        href={href as Route}
        className="grid justify-items-center gap-1.5 rounded-xl py-1 text-[0.8125rem] outline-none focus-visible:ring-2 focus-visible:ring-ring active:opacity-60"
      >
        <span className="grid size-13 place-items-center rounded-2xl bg-muted">
          <Icon aria-hidden="true" className="size-5.5" />
        </span>
        {label}
      </Link>
    </li>
  );
}

function SourceRow({ source }: { source: Source }) {
  const t = useT();
  const locale = useLocale();
  const ago = useRelativeTime();
  return (
    <ListRow
      icon={source.kind === "device" ? Smartphone : HardDrive}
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
    tables: ["files", "sources", "queue", "meta"],
    throttleMs: 1500,
  });
  const empty = !loading && data.report.files === 0 && data.health.waiting === 0;
  const now = useNow();
  const phoneDays =
    data.lastPhone && now && data.sources.some((s) => s.kind === "device")
      ? Math.floor((now - data.lastPhone) / 86_400_000)
      : 0;
  const to = (route: (typeof ROUTES)[keyof typeof ROUTES]) => localeHref(locale, route);

  return (
    <Screen
      title={t("app.home")}
      width="wide"
      actions={
        <Button
          variant="ghost"
          size="icon"
          onClick={openPalette}
          aria-label={t("palette.open")}
          className="md:hidden"
        >
          <Search aria-hidden="true" className="size-5.5" />
        </Button>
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
        // One column on a phone (in `order`), two on a desktop.
        <div className="flex flex-col gap-7 lg:grid lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start lg:gap-8">
          <div className="max-lg:contents lg:grid lg:gap-8">
            <div className="max-lg:order-1">
              {loading ? (
                <Skeleton className="h-19 w-full rounded-xl" />
              ) : (
                <BackupStatus sources={data.sources} health={data.health} href={to(ROUTES.upload)} />
              )}
            </div>
            {phoneDays >= PHONE_REMINDER_DAYS ? (
              <div className="flex items-center gap-3 rounded-xl bg-muted py-2.5 pr-2.5 pl-4 max-lg:order-2">
                <Smartphone aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
                <p className="flex-1 text-sm text-pretty">
                  {t("overview.phoneReminder", { count: phoneDays })}
                </p>
                <ButtonLink href={to(ROUTES.upload)} size="sm">
                  {t("overview.phoneReminderCta")}
                </ButtonLink>
              </div>
            ) : null}
            <section aria-labelledby="recent-h" className="min-w-0 max-lg:order-4">
              <div className="mb-2 flex min-h-7 items-center justify-between px-1">
                <h2 id="recent-h" className="text-sm font-medium text-muted-foreground">
                  {t("overview.recent")}
                </h2>
                <Link
                  href={to(ROUTES.files)}
                  className="-mr-1 flex items-center rounded-md px-1 py-1 text-sm font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {t("overview.seeAll")}
                  <ChevronRight aria-hidden="true" className="size-4" />
                </Link>
              </div>
              <ul className="-mx-4 no-scrollbar flex snap-x scroll-px-4 gap-2.5 overflow-x-auto overscroll-x-contain px-4 md:mx-0 md:grid md:grid-cols-6 md:gap-3 md:overflow-visible md:px-0">
                {loading
                  ? Array.from({ length: RECENT }, (_, i) => (
                      <li key={i} className="w-26 shrink-0 md:w-auto">
                        <Skeleton className="aspect-square w-full rounded-xl" />
                        <Skeleton className="mt-2 h-3 w-2/3 rounded" />
                      </li>
                    ))
                  : data.recent.map((f) => <RecentTile key={f.id} entry={f} />)}
              </ul>
            </section>
            <div className="empty:hidden max-lg:order-7">
              <BiggestFiles files={data.report.largest} />
            </div>
          </div>
          <div className="max-lg:contents lg:grid lg:gap-8">
            <div className="max-lg:order-5">
              <StorageCard report={data.report} loading={loading} />
            </div>
            <nav aria-label={t("overview.shortcuts")} className="order-3 md:hidden">
              <ul className="grid grid-cols-4 gap-2">
                <Shortcut icon={LockKeyhole} label={t("app.vault")} href={to(ROUTES.vault)} />
                <Shortcut icon={Link2} label={t("app.shares")} href={to(ROUTES.shares)} />
                <Shortcut
                  icon={Star}
                  label={t("files.favorites")}
                  href={`${to(ROUTES.files)}?show=favorites`}
                />
                <Shortcut icon={Trash2} label={t("app.trash")} href={to(ROUTES.trash)} />
              </ul>
            </nav>
            {data.sources.length ? (
              <div className="max-lg:order-6">
                <ListGroup title={t("overview.sources")}>
                  {data.sources.map((s) => (
                    <SourceRow key={s.id} source={s} />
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
        </div>
      )}
    </Screen>
  );
}
