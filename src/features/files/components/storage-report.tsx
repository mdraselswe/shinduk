"use client";

import { Trash2 } from "lucide-react";
import { useState } from "react";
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

/** How much is kept in Telegram, and of what. Nothing is deleted from here. */
export function StorageCard({ report, loading }: { report: StorageReport; loading: boolean }) {
  const t = useT();
  const fmt = useFormatter();
  const locale = useLocale();
  const total = report.byKind.reduce((n, k) => n + k.bytes, 0) + report.vault.bytes;
  const parts = [
    ...report.byKind.map((k) => ({
      key: k.kind,
      label: t(`files.kind.${k.kind}`),
      bytes: k.bytes,
      colour: KIND_COLOUR[k.kind],
    })),
    ...(report.vault.files > 0
      ? [{ key: "vault", label: t("app.vault"), bytes: report.vault.bytes, colour: "bg-foreground" }]
      : []),
  ];
  return (
    <ListGroup title={t("storage.title")}>
      <div className="p-4">
        {loading ? (
          <>
            <Skeleton className="h-9 w-32 rounded-md" />
            <Skeleton className="mt-4 h-2.5 w-full rounded-full" />
            <Skeleton className="mt-4 h-24 w-full rounded-md" />
          </>
        ) : (
          <>
            <p className="flex items-baseline justify-between gap-3 nums">
              <span className="text-[1.75rem] leading-9 font-semibold tracking-[-0.02em]">
                {formatBytes(report.bytes)}
              </span>
              <span className="text-[0.8125rem] text-muted-foreground">
                {t("files.count", { count: report.files, n: fmt.number(report.files) })}
              </span>
            </p>
            {total > 0 ? (
              <>
                <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
                  {parts.map((p) => (
                    <span
                      key={p.key}
                      className={cn("h-full min-w-1", p.colour)}
                      style={{ flexGrow: Math.max(0.01, p.bytes / total), flexBasis: 0 }}
                    />
                  ))}
                </div>
                <ul className="mt-4 grid gap-2 text-[0.9375rem] md:text-sm">
                  {parts.map((p) => (
                    <li key={p.key} className="flex items-center gap-2.5">
                      <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", p.colour)} />
                      <span className="flex-1 truncate">{p.label}</span>
                      <span className="text-muted-foreground nums">{formatBytes(p.bytes)}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </>
        )}
      </div>
      {report.trash.files > 0 ? (
        <ListRow
          icon={Trash2}
          title={t("storage.trash")}
          sub={t("storage.trashSub", { count: report.trash.files, size: formatBytes(report.trash.bytes) })}
          href={localeHref(locale, ROUTES.trash)}
        />
      ) : null}
    </ListGroup>
  );
}

function BigFile({ entry, onOpen }: { entry: FileEntry; onOpen: () => void }) {
  const name = useDisplayName(entry);
  return (
    <ListRow
      leading={<FileThumb entry={entry} className="size-10 shrink-0 rounded-md" iconClassName="size-5" />}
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
