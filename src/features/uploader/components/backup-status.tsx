"use client";

import { CircleAlert, CircleCheck, Loader2, Plus, RotateCcw } from "lucide-react";
import type { Route } from "next";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { libraryDb, useLive, type Source } from "@/features/library";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { useFormatter, useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { resumeText, uploadEngine, type QueueHold } from "../engine";
import { folderPermission } from "../sources";
import { useUploadEngine } from "../use-upload-engine";

/** A synced folder not looked at for this long is worth a word. */
const STALE_SCAN_MS = 2 * 24 * 60 * 60 * 1000;

export interface BackupHealth {
  waiting: number;
  failed: number;
  lastFinishedAt: number | null;
}

export type StatusIssue =
  | { kind: "permission"; label: string }
  | { kind: "stale"; label: string; since: number }
  | { kind: "failed"; count: number }
  | { kind: "holding"; reason: QueueHold }
  | { kind: "paused" };

/** What needs the user's attention, most important first. Pure, for tests. */
export function statusIssues(input: {
  sources: readonly Pick<Source, "label" | "kind" | "autoSync" | "lastScanAt">[];
  needsPermission: ReadonlySet<string>;
  failed: number;
  holding: QueueHold | null;
  paused: boolean;
  now: number;
}): StatusIssue[] {
  const issues: StatusIssue[] = [];
  for (const label of input.needsPermission) issues.push({ kind: "permission", label });
  if (input.failed > 0) issues.push({ kind: "failed", count: input.failed });
  if (input.paused) issues.push({ kind: "paused" });
  else if (input.holding) issues.push({ kind: "holding", reason: input.holding });
  for (const s of input.sources) {
    if (s.kind !== "folder" || !s.autoSync || input.needsPermission.has(s.label)) continue;
    if (s.lastScanAt && input.now - s.lastScanAt > STALE_SCAN_MS)
      issues.push({ kind: "stale", label: s.label, since: s.lastScanAt });
  }
  return issues;
}

/**
 * Is everything backed up, and if not, what to do. On Home it gets `href`, a
 * way to the Backup screen where the rest can be fixed.
 */
export function BackupStatus({
  sources,
  health,
  href,
}: {
  sources: Source[];
  health: BackupHealth;
  href?: string;
}) {
  const t = useT();
  const fmt = useFormatter();
  const ago = useRelativeTime();
  const engine = useUploadEngine();
  const folderIds = sources
    .filter((s) => s.kind === "folder")
    .map((s) => s.id)
    .join(",");
  // Folder permissions can only be read asynchronously: a live query on the folders.
  const { data: checked } = useLive(
    `permissions:${folderIds}`,
    async () => {
      const missing = new Set<string>();
      for (const s of sources) {
        if (s.kind !== "folder") continue;
        const p = await folderPermission(s.id).catch(() => "missing" as const);
        const waiting = await libraryDb()
          .queue.where("sourceId")
          .equals(s.id)
          .filter((q) => q.state === "queued" && q.error === "permission")
          .count()
          .catch(() => 0);
        if (p === "prompt" || p === "denied" || waiting > 0) missing.add(s.label);
      }
      return { missing, now: Date.now() };
    },
    { missing: new Set<string>(), now: 0 },
    { tables: ["sources", "handles", "queue"], throttleMs: 2000 },
  );
  const { missing: needsPermission, now } = checked;

  if (sources.length === 0) return null;
  const issues = statusIssues({
    sources,
    needsPermission,
    failed: health.failed,
    holding: engine.holding,
    paused: engine.paused,
    now,
  });
  const working = health.waiting > 0 && !engine.paused && !engine.holding;
  const tone = issues.length ? "attention" : working ? "working" : "ok";
  const Icon = tone === "ok" ? CircleCheck : tone === "working" ? Loader2 : CircleAlert;

  const textOf = (issue: StatusIssue) =>
    issue.kind === "permission"
      ? t("status.permission", { name: issue.label })
      : issue.kind === "stale"
        ? t("status.stale", { name: issue.label, when: ago(issue.since) })
        : issue.kind === "failed"
          ? t("status.failed", { count: issue.count })
          : issue.kind === "paused"
            ? t("status.paused")
            : issue.reason === "telegram"
              ? t("dock.waitTelegram", { time: resumeText(engine.resumeAt, fmt) })
              : t(issue.reason === "wifi" ? "dock.waitWifi" : "dock.waitBattery");
  const fixFor = (issue: StatusIssue) =>
    issue.kind === "failed" ? (
      <Button size="sm" variant="outline" onClick={() => void uploadEngine.retryFailed()}>
        <RotateCcw aria-hidden="true" />
        {t("upload.retry")}
      </Button>
    ) : issue.kind === "paused" ? (
      <Button size="sm" variant="outline" onClick={() => uploadEngine.resume()}>
        {t("upload.resume")}
      </Button>
    ) : null;

  // One short problem is the headline itself; several, or a long one, get a list.
  const [first] = issues;
  const only =
    tone === "attention" &&
    issues.length === 1 &&
    first &&
    first.kind !== "permission" &&
    first.kind !== "stale"
      ? first
      : null;

  return (
    <section aria-labelledby="status-h" className="overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center gap-3.5 p-4">
        <span
          className={cn(
            "grid size-11 shrink-0 place-items-center rounded-full",
            tone === "ok" && "bg-success/12 text-success",
            tone === "working" && "bg-tint text-primary",
            tone === "attention" && "bg-warning/20 text-foreground",
          )}
        >
          <Icon
            aria-hidden="true"
            className={cn("size-5.5", tone === "working" && "animate-spin motion-reduce:animate-none")}
          />
        </span>
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 id="status-h" className="text-base leading-snug font-semibold text-pretty">
            {tone === "ok"
              ? t("status.ok")
              : tone === "working"
                ? t("status.working", { count: health.waiting })
                : only
                  ? textOf(only)
                  : t("status.attention", { count: issues.length })}
          </h2>
          <p className="text-[0.8125rem] text-muted-foreground">
            {health.lastFinishedAt
              ? t("status.lastUpload", { when: ago(health.lastFinishedAt) })
              : t("status.noUploads")}
          </p>
        </div>
        {only ? (
          fixFor(only)
        ) : href ? (
          <ButtonLink
            href={href as Route}
            variant={tone === "attention" ? "default" : "outline"}
            size="sm"
            aria-label={t(tone === "ok" ? "status.add" : "status.open")}
            className={cn(tone === "ok" && "max-md:size-9 max-md:px-0")}
          >
            {tone === "ok" ? <Plus aria-hidden="true" className="md:hidden" /> : null}
            <span className={cn(tone === "ok" && "max-md:hidden")}>
              {t(tone === "ok" ? "status.add" : "status.open")}
            </span>
          </ButtonLink>
        ) : null}
      </div>
      {issues.length && !only ? (
        <ul className="divide-y border-t text-sm">
          {issues.map((issue, i) => (
            <li key={i} className="flex min-h-12 items-center gap-3 px-4 py-2">
              <span className="min-w-0 flex-1 text-pretty">{textOf(issue)}</span>
              {fixFor(issue)}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
