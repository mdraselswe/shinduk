"use client";

import { CopyPlus, Download, History } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatBytes, useLive, type FileEntry } from "@/features/library";
import { useFormatter, useT } from "@/i18n/client";
import { earlierVersions, restoreVersion } from "../versions";
import { KEEP_VERSIONS } from "../version-rules";

/** In a file's details: the copies it replaced, to download or put back beside it. */
export function EarlierVersions({
  entry,
  download,
}: {
  entry: FileEntry;
  download: (entries: readonly FileEntry[]) => void;
}) {
  const t = useT();
  const fmt = useFormatter();
  const [busy, setBusy] = useState<string | null>(null);
  const { data: versions } = useLive(
    `versions-${entry.id}`,
    () => (entry.vault ? Promise.resolve([]) : earlierVersions(entry)),
    [] as FileEntry[],
  );
  if (versions.length === 0) return null;

  const restore = async (version: FileEntry) => {
    setBusy(version.id);
    try {
      const copy = await restoreVersion(version, entry);
      toast.success(t("versions.restored", { name: copy.name }));
    } catch (error) {
      toast.error(t("common.error", { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby={`versions-${entry.id}`} className="grid gap-2">
      <h3
        id={`versions-${entry.id}`}
        className="flex items-center gap-2 text-[0.9375rem] font-semibold md:text-sm"
      >
        <History aria-hidden="true" className="size-4 text-muted-foreground" />
        {t("versions.title", { count: versions.length })}
      </h3>
      <ul className="grid divide-y rounded-2xl bg-muted/50">
        {versions.map((version) => (
          <li key={version.id} className="flex items-center gap-2 px-3.5 py-2.5">
            <div className="grid min-w-0 flex-1 gap-0.5">
              <p className="text-[0.9375rem] font-medium nums md:text-sm">
                {fmt.dateTime(version.modifiedAt)}
              </p>
              <p className="text-[0.8125rem] text-muted-foreground nums md:text-xs">
                {t("versions.replaced", {
                  when: fmt.date(version.trashedAt ?? version.uploadedAt),
                  size: formatBytes(version.size),
                })}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("versions.download", { when: fmt.dateTime(version.modifiedAt) })}
              title={t("files.download")}
              onClick={() => download([version])}
            >
              <Download aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("versions.restore", { when: fmt.dateTime(version.modifiedAt) })}
              title={t("versions.restoreShort")}
              disabled={busy !== null}
              onClick={() => void restore(version)}
            >
              <CopyPlus aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
      <p className="text-xs text-pretty text-muted-foreground">
        {t("versions.note", { count: KEEP_VERSIONS })}
      </p>
    </section>
  );
}
