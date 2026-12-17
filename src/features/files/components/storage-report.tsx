"use client";

import { ArrowRight, HardDrive, Trash2 } from "lucide-react";
import Link from "next/link";
import { ROUTES } from "@/config/routes";
import { formatBytes, libraryDb, useLive, type FileEntry, type FileKind } from "@/features/library";
import { useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { cn } from "@/lib/utils";
import { storageReport, type StorageReport as Report } from "../storage";
import { useFileActions } from "./file-actions";
import { FileThumb, useDisplayName } from "./file-thumb";

const KIND_COLOUR: Record<FileKind, string> = {
  photo: "bg-chart-1",
  video: "bg-chart-2",
  audio: "bg-chart-3",
  document: "bg-chart-4",
  archive: "bg-chart-5",
  other: "bg-muted-foreground",
};

const EMPTY: Report = {
  files: 0,
  bytes: 0,
  byKind: [],
  largest: [],
  trash: { files: 0, bytes: 0 },
  vault: { files: 0, bytes: 0 },
};

function BigFile({ entry, onOpen }: { entry: FileEntry; onOpen: () => void }) {
  const name = useDisplayName(entry);
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-3 rounded-lg p-1.5 text-left hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <FileThumb entry={entry} className="size-10 shrink-0 rounded-md" />
        <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
        <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{formatBytes(entry.size)}</span>
      </button>
    </li>
  );
}

/**
 * What the library holds in Telegram: by kind, the biggest files, the trash.
 * Nothing is deleted from here; it points to Trash and to the folders'
 * "Free up space" (which asks first).
 */
export function StorageReport() {
  const t = useT();
  const locale = useLocale();
  const actions = useFileActions();
  const { data: report } = useLive(
    "storage-report",
    async () => storageReport(await libraryDb().files.toArray()),
    EMPTY,
    {
      tables: ["files"],
      throttleMs: 2000,
    },
  );
  if (report.files === 0 && report.trash.files === 0) return null;
  const kindsTotal = report.byKind.reduce((n, k) => n + k.bytes, 0);

  return (
    <section
      aria-labelledby="storage-h2"
      className="grid gap-5 rounded-2xl border bg-card p-5 shadow-(--shadow-card)"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="storage-h2" className="flex items-center gap-2 font-heading text-lg font-semibold">
          <HardDrive aria-hidden="true" className="size-5 text-primary" />
          {t("storage.title")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("storage.total", { size: formatBytes(report.bytes), count: report.files })}
        </p>
      </div>

      {kindsTotal > 0 ? (
        <div className="grid gap-3">
          <div className="flex h-3 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            {report.byKind.map((k) => (
              <span
                key={k.kind}
                className={cn("h-full", KIND_COLOUR[k.kind])}
                style={{ width: `${String(Math.max(1, (k.bytes / kindsTotal) * 100))}%` }}
              />
            ))}
          </div>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-3">
            {report.byKind.map((k) => (
              <li key={k.kind} className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn("size-2.5 shrink-0 rounded-full", KIND_COLOUR[k.kind])}
                />
                <span className="truncate">{t(`files.kind.${k.kind}`)}</span>
                <span className="ml-auto text-muted-foreground tabular-nums">{formatBytes(k.bytes)}</span>
              </li>
            ))}
            {report.vault.files > 0 ? (
              <li className="flex items-center gap-2">
                <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full border" />
                <span className="truncate">{t("storage.vault")}</span>
                <span className="ml-auto text-muted-foreground tabular-nums">
                  {formatBytes(report.vault.bytes)}
                </span>
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}

      {report.largest.length > 0 ? (
        <div className="grid gap-2">
          <h3 className="text-sm font-medium">{t("storage.largest")}</h3>
          <ul className="grid gap-0.5 sm:grid-cols-2 sm:gap-x-4">
            {report.largest.map((f) => (
              <BigFile key={f.id} entry={f} onOpen={() => actions.info(f)} />
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid gap-2 border-t pt-4 text-sm">
        {report.trash.files > 0 ? (
          <Link
            href={localeHref(locale, ROUTES.trash)}
            className="flex items-center gap-2 rounded-lg p-1.5 hover:bg-muted"
          >
            <Trash2 aria-hidden="true" className="size-4 text-muted-foreground" />
            <span className="flex-1">
              {t("storage.trash", { count: report.trash.files, size: formatBytes(report.trash.bytes) })}
            </span>
            <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground" />
          </Link>
        ) : null}
        <Link
          href={localeHref(locale, ROUTES.upload)}
          className="flex items-center gap-2 rounded-lg p-1.5 hover:bg-muted"
        >
          <HardDrive aria-hidden="true" className="size-4 text-muted-foreground" />
          <span className="flex-1">{t("storage.freeDevice")}</span>
          <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground" />
        </Link>
      </div>
      {actions.dialogs}
    </section>
  );
}
