"use client";

import { CircleAlert, CircleCheck, Loader2, Plus, RotateCcw } from "lucide-react";
import type { Route } from "next";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { Skeleton } from "@/components/ui/skeleton";
import { ROUTES } from "@/config/routes";
import { getMeta, lostFiles, META, useLive, type Source } from "@/features/library";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { useFormatter, useLocale, useT } from "@/i18n/client";
import { localeHref } from "@/lib/locale-href";
import { cn } from "@/lib/utils";
import { HOLD_TEXT, resumeText, uploadEngine, waitReason } from "../engine";
import { countWaitingForAccess } from "../overview";
import { folderPermission } from "../sources";
import { useUploadEngine } from "../use-upload-engine";

/** The index is saved every few minutes: failing for this long is no hiccup. */
const INDEX_FAILED_MS = 60 * 60 * 1000;
/** A synced folder not looked at for this long is worth a word. */
const STALE_SCAN_MS = 2 * 24 * 60 * 60 * 1000;

export interface BackupHealth {
  waiting: number;
  failed: number;
  lastFinishedAt: number | null;
}

type WaitReason = NonNullable<ReturnType<typeof waitReason>>;

export type StatusIssue =
  | { kind: "permission"; label: string }
  | { kind: "stale"; label: string; since: number }
  | { kind: "failed"; count: number }
  | { kind: "lost"; count: number }
  | { kind: "index"; since: number }
  | { kind: "holding"; reason: WaitReason }
  | { kind: "paused" };

/** What needs the user's attention, most important first. Pure, for tests. */
export function statusIssues(input: {
  sources: readonly Pick<Source, "label" | "kind" | "autoSync" | "lastScanAt">[];
  needsPermission: ReadonlySet<string>;
  failed: number;
  /** Files a backup check found missing on Telegram. */
  lost?: number;
  /** Since when the index can't be saved to Telegram. */
  indexFailedSince?: number | null;
  holding: WaitReason | null;
  paused: boolean;
  now: number;
}): StatusIssue[] {
  const issues: StatusIssue[] = [];
  for (const label of input.needsPermission) issues.push({ kind: "permission", label });
  if (input.failed > 0) issues.push({ kind: "failed", count: input.failed });
  if (input.lost) issues.push({ kind: "lost", count: input.lost });
  if (input.indexFailedSince && input.now - input.indexFailedSince > INDEX_FAILED_MS)
    issues.push({ kind: "index", since: input.indexFailedSince });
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
 * The hero card: is everything backed up, and if not, what to do. On Home it gets `href`, a
 * way to the Backup screen where the rest can be fixed.
 */
export function BackupStatus({
  sources,
  health,
  href,
  art,
}: {
  sources: Source[];
  health: BackupHealth;
  href?: string;
  /** A picture at the right (Home: the newest photos). */
  art?: ReactNode;
}) {
  const t = useT();
  const fmt = useFormatter();
  const ago = useRelativeTime();
  const locale = useLocale();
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
        const waiting = await countWaitingForAccess(s.id).catch(() => 0);
        if (p === "prompt" || p === "denied" || waiting > 0) missing.add(s.label);
      }
      return { missing, now: Date.now() };
    },
    { missing: new Set<string>(), now: 0 },
    { tables: ["sources", "handles", "queue"], throttleMs: 2000 },
  );
  const { missing: needsPermission, now } = checked;
  const { data: lost } = useLive("status-lost", async () => (await lostFiles()).length, 0, { keep: true });
  const { data: indexFailedSince } = useLive(
    "status-index",
    async () => (await getMeta<number | null>(META.indexFailedSince)) ?? null,
    null,
    { keep: true },
  );

  if (sources.length === 0) return null;
  const issues = statusIssues({
    sources,
    needsPermission,
    failed: health.failed,
    lost,
    indexFailedSince,
    holding: health.waiting > 0 || engine.holding ? waitReason(engine) : null,
    paused: engine.paused,
    now,
  });
  const working = health.waiting > 0 && !engine.paused && !waitReason(engine);
  const tone = issues.length ? "attention" : working ? "working" : "ok";
  const Icon = tone === "ok" ? CircleCheck : tone === "working" ? Loader2 : CircleAlert;

  const textOf = (issue: StatusIssue) =>
    issue.kind === "permission"
      ? t("status.permission", { name: issue.label })
      : issue.kind === "stale"
        ? t("status.stale", { name: issue.label, when: ago(issue.since) })
        : issue.kind === "failed"
          ? t("status.failed", { count: issue.count })
          : issue.kind === "lost"
            ? t("check.lost", { count: issue.count })
            : issue.kind === "index"
              ? t("status.index", { when: ago(issue.since) })
              : issue.kind === "paused"
                ? t("status.paused")
                : issue.reason === "telegram"
                  ? t("dock.waitTelegram", { time: resumeText(engine.resumeAt, fmt) })
                  : t(HOLD_TEXT[issue.reason]);
  // One short problem is the headline itself; several, or a long one, get a list.
  const [first] = issues;
  const only =
    tone === "attention" &&
    issues.length === 1 &&
    first &&
    first.kind !== "permission" &&
    first.kind !== "index" &&
    first.kind !== "stale"
      ? first
      : null;

  const fixFor = (issue: StatusIssue) =>
    issue.kind === "failed" ? (
      <Button size={only ? "default" : "sm"} onClick={() => void uploadEngine.retryFailed()}>
        <RotateCcw aria-hidden="true" />
        {t("upload.retry")}
      </Button>
    ) : issue.kind === "lost" ? (
      <ButtonLink size={only ? "default" : "sm"} href={localeHref(locale, ROUTES.settings)}>
        {t("check.see")}
      </ButtonLink>
    ) : issue.kind === "paused" ? (
      <Button size={only ? "default" : "sm"} onClick={() => uploadEngine.resume()}>
        {t("upload.resume")}
      </Button>
    ) : null;

  return (
    <section
      aria-labelledby="status-h"
      className={cn(
        "group/hero relative flex h-full min-h-44 items-center gap-2 overflow-hidden rounded-3xl bg-(image:--hero) p-5 shadow-(--shadow-card) md:gap-4 md:p-9",
        art && "md:min-h-76",
      )}
    >
      <div className="grid min-w-0 flex-1 content-center justify-items-start gap-3 md:gap-4">
        <p className="flex max-w-full items-center gap-2 rounded-lg bg-card py-1.5 pr-3.5 pl-2 text-xs font-semibold shadow-(--shadow-control)">
          <Icon
            aria-hidden="true"
            className={cn(
              "size-4.5 shrink-0",
              tone === "ok" && "text-success",
              tone === "working" && "animate-spin text-primary motion-reduce:animate-none",
              tone === "attention" && "text-ink-5",
            )}
          />
          <span className="truncate">
            {health.lastFinishedAt
              ? t("status.lastUpload", { when: ago(health.lastFinishedAt) })
              : t("status.noUploads")}
          </span>
        </p>
        <h2
          id="status-h"
          className="max-w-md text-[1.5rem] leading-[1.15] font-bold tracking-[-0.035em] text-pretty md:text-[2.125rem] md:leading-[1.12]"
        >
          {tone === "ok"
            ? t("status.ok")
            : tone === "working"
              ? t("status.working", { count: health.waiting })
              : only
                ? textOf(only)
                : t("status.attention", { count: issues.length })}
        </h2>
        {issues.length && !only ? (
          <ul className="grid w-full max-w-lg gap-2 text-sm">
            {issues.map((issue, i) => (
              <li
                key={i}
                className="flex min-h-12 items-center gap-3 rounded-2xl bg-card/80 py-2 pr-2 pl-4 font-medium"
              >
                <span className="min-w-0 flex-1 text-pretty">{textOf(issue)}</span>
                {fixFor(issue)}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="mt-1 flex flex-wrap gap-2 empty:hidden">
          {only ? fixFor(only) : null}
          {href ? (
            <ButtonLink href={href as Route} variant={only ? "outline" : "default"}>
              {tone === "ok" ? <Plus aria-hidden="true" /> : null}
              {t(tone === "ok" ? "status.add" : "status.open")}
            </ButtonLink>
          ) : null}
        </div>
      </div>
      {art}
    </section>
  );
}

/** The hero's place while the library opens: the same card, quiet. */
export function BackupStatusSkeleton({ tall }: { tall?: boolean }) {
  return (
    <div
      className={cn(
        "grid h-full min-h-44 content-center gap-4 rounded-3xl bg-(image:--hero) p-5 shadow-(--shadow-card) md:p-9",
        tall && "md:min-h-76",
      )}
    >
      <Skeleton className="h-8 w-44 rounded-lg bg-card" />
      <Skeleton className="h-8 w-3/5 rounded-xl bg-card md:h-10" />
      <Skeleton className="h-(--control-h) w-32 rounded-(--control-radius) bg-card" />
    </div>
  );
}
