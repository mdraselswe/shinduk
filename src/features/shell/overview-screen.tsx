"use client";

import {
  ArrowRight,
  BellRing,
  CloudUpload,
  DatabaseBackup,
  Files,
  Gem,
  HardDrive,
  Images,
  Smartphone,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { ScreenHeader } from "@/components/app/screen-header";
import { ChestScene } from "@/components/illustrations/chest-scene";
import { ButtonLink } from "@/components/ui/button-link";
import { Skeleton } from "@/components/ui/skeleton";
import { ROUTES } from "@/config/routes";
import { FileThumb, libraryStats, StorageReport, useDisplayName } from "@/features/files";
import {
  formatBytes,
  getMeta,
  libraryDb,
  META,
  useLive,
  type FileEntry,
  type Source,
} from "@/features/library";
import { currentUser } from "@/features/session";
import { useNow, useRelativeTime } from "@/hooks/use-relative-time";
import { useFormatter, useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";

const PHONE_REMINDER_DAYS = 7;

async function loadOverview() {
  const db = libraryDb();
  const [stats, sources, recent, lastBackupAt, lastPhone, premium] = await Promise.all([
    libraryStats(),
    db.sources.filter((s) => s.kind !== "vault").toArray(),
    db.files
      .orderBy("uploadedAt")
      .reverse()
      .filter((f) => !f.trashedAt && !f.vault)
      .limit(12)
      .toArray(),
    getMeta<number>(META.lastBackupAt),
    getMeta<number>(META.lastPhoneBackupAt),
    getMeta<boolean>(META.premium),
  ]);
  return {
    stats,
    sources,
    recent,
    lastBackupAt: lastBackupAt ?? null,
    lastPhone: lastPhone ?? null,
    premium: Boolean(premium),
  };
}

type Overview = Awaited<ReturnType<typeof loadOverview>>;

function Stat({
  icon: Icon,
  label,
  value,
  loading,
}: {
  icon: typeof Files;
  label: string;
  value: string;
  loading: boolean;
}) {
  return (
    <div className="grid gap-1 rounded-2xl border bg-card p-4 shadow-(--shadow-card)">
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        <Icon aria-hidden="true" className="size-4 text-primary" />
        {label}
      </span>
      {loading ? (
        <Skeleton className="h-[1lh] w-20 font-heading text-2xl" />
      ) : (
        <span className="font-heading text-2xl font-semibold tabular-nums">{value}</span>
      )}
    </div>
  );
}

function RecentTile({ entry, href }: { entry: FileEntry; href: Route }) {
  const name = useDisplayName(entry);
  return (
    <li>
      <Link href={href} className="group block focus-visible:outline-none">
        <FileThumb
          entry={entry}
          className="aspect-square w-full rounded-xl transition-transform duration-(--motion-fast) group-hover:-translate-y-0.5 group-focus-visible:ring-3 group-focus-visible:ring-ring/50"
        />
        <span className="mt-1.5 block truncate text-xs">{name}</span>
      </Link>
    </li>
  );
}

function SourceRow({ source }: { source: Source }) {
  const t = useT();
  const ago = useRelativeTime();
  const Icon = source.kind === "device" ? Smartphone : HardDrive;
  return (
    <li className="flex items-center gap-3 py-2.5">
      <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{source.label}</span>
      <span className="text-xs text-muted-foreground">
        {source.lastScanAt
          ? t("upload.source.lastScan", { when: ago(source.lastScanAt) })
          : source.kind === "folder"
            ? t("upload.source.neverScanned")
            : ""}
      </span>
    </li>
  );
}

export function OverviewScreen() {
  const t = useT();
  const fmt = useFormatter();
  const locale = useLocale();
  const ago = useRelativeTime();
  const user = currentUser();
  const initial: Overview = {
    stats: { files: 0, bytes: 0, media: 0, lastUpload: null },
    sources: [],
    recent: [],
    lastBackupAt: null,
    lastPhone: null,
    premium: false,
  };
  const { data, loading } = useLive("overview", loadOverview, initial, {
    tables: ["files", "sources", "queue", "activity", "meta"],
    throttleMs: 1500,
  });
  const empty = !loading && data.stats.files === 0;
  const hasPhone = data.sources.some((s) => s.kind === "device");
  const now = useNow();
  const phoneDays = data.lastPhone && now ? Math.floor((now - data.lastPhone) / 86_400_000) : null;

  return (
    <div className="mx-auto grid max-w-6xl gap-8">
      <ScreenHeader title={t("overview.greeting", { name: user?.firstName ?? "" })} sub={t("overview.sub")} />

      {empty ? (
        <section className="grid items-center gap-6 rounded-3xl border bg-card p-6 shadow-(--shadow-card) md:grid-cols-[1fr_auto] md:p-10">
          <div className="grid gap-3">
            <h2 className="font-heading text-2xl font-semibold">{t("overview.emptyTitle")}</h2>
            <p className="max-w-md text-pretty text-muted-foreground">{t("overview.emptyBody")}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <ButtonLink href={localeHref(locale, ROUTES.upload)}>
                <CloudUpload aria-hidden="true" />
                {t("overview.addFolder")}
              </ButtonLink>
              <ButtonLink href={localeHref(locale, ROUTES.upload)} variant="outline">
                <Smartphone aria-hidden="true" />
                {t("overview.addPhone")}
              </ButtonLink>
            </div>
          </div>
          <ChestScene className="mx-auto w-56 md:w-72" />
        </section>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              icon={Files}
              label={t("overview.files")}
              value={fmt.number(data.stats.files)}
              loading={loading}
            />
            <Stat
              icon={DatabaseBackup}
              label={t("overview.size")}
              value={formatBytes(data.stats.bytes)}
              loading={loading}
            />
            <Stat
              icon={Images}
              label={t("overview.photos")}
              value={fmt.number(data.stats.media)}
              loading={loading}
            />
            <Stat
              icon={CloudUpload}
              label={t("overview.lastBackup")}
              value={data.stats.lastUpload ? ago(data.stats.lastUpload) : t("overview.never")}
              loading={loading}
            />
          </div>

          {hasPhone && phoneDays !== null && phoneDays >= PHONE_REMINDER_DAYS ? (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-highlight/50 bg-highlight/10 p-4">
              <BellRing aria-hidden="true" className="size-5 shrink-0" />
              <p className="flex-1 text-sm">{t("overview.phoneReminder", { count: phoneDays })}</p>
              <ButtonLink href={localeHref(locale, ROUTES.upload)} size="sm">
                {t("overview.phoneReminderCta")}
              </ButtonLink>
            </div>
          ) : null}

          <section aria-labelledby="recent-h">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="recent-h" className="font-heading text-lg font-semibold">
                {t("overview.recent")}
              </h2>
              <ButtonLink href={localeHref(locale, ROUTES.files)} variant="ghost" size="sm">
                {t("overview.seeAll")}
                <ArrowRight aria-hidden="true" />
              </ButtonLink>
            </div>
            {loading ? (
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
                {Array.from({ length: 6 }, (_, i) => (
                  <Skeleton key={i} className="aspect-square rounded-xl" />
                ))}
              </div>
            ) : (
              <ul className="grid grid-cols-3 gap-3 sm:grid-cols-6">
                {data.recent.map((f) => (
                  <RecentTile
                    key={f.id}
                    entry={f}
                    href={
                      `${localeHref(locale, ROUTES.files)}?source=${encodeURIComponent(f.sourceId)}&path=${encodeURIComponent(f.path.split("/").slice(0, -1).join("/"))}` as Route
                    }
                  />
                ))}
              </ul>
            )}
          </section>

          <div className="grid gap-4 md:grid-cols-2">
            <section
              aria-labelledby="sources-h2"
              className="rounded-2xl border bg-card p-5 shadow-(--shadow-card)"
            >
              <div className="mb-2 flex items-center justify-between">
                <h2 id="sources-h2" className="font-heading text-lg font-semibold">
                  {t("overview.sources")}
                </h2>
                <ButtonLink href={localeHref(locale, ROUTES.upload)} variant="ghost" size="sm">
                  {t("overview.addFolder")}
                </ButtonLink>
              </div>
              <ul className="divide-y">
                {data.sources.map((s) => (
                  <SourceRow key={s.id} source={s} />
                ))}
              </ul>
            </section>
            <section className="grid content-start gap-3 rounded-2xl border bg-card p-5 shadow-(--shadow-card)">
              <p className="flex items-center gap-2 text-sm">
                <DatabaseBackup aria-hidden="true" className="size-4 text-success" />
                {data.lastBackupAt
                  ? t("overview.indexSafe", { when: ago(data.lastBackupAt) })
                  : t("overview.never")}
              </p>
              {data.premium ? (
                <p className="flex items-center gap-2 text-sm">
                  <Gem aria-hidden="true" className="size-4 text-highlight" />
                  {t("overview.premium")}
                </p>
              ) : null}
            </section>
          </div>
          <StorageReport />
        </>
      )}
    </div>
  );
}
