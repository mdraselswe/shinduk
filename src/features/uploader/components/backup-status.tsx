"use client";

import { CircleAlert, CircleCheck, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLive, type Source } from "@/features/library";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { uploadEngine } from "../engine";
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
  | { kind: "holding"; reason: "wifi" | "battery" }
  | { kind: "paused" };

/** What needs the user's attention, most important first. Pure, for tests. */
export function statusIssues(input: {
  sources: readonly Pick<Source, "label" | "kind" | "autoSync" | "lastScanAt">[];
  needsPermission: ReadonlySet<string>;
  failed: number;
  holding: "wifi" | "battery" | null;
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

/** The top of the Backup screen: is everything backed up, and if not, what to do. */
export function BackupStatus({ sources, health }: { sources: Source[]; health: BackupHealth }) {
  const t = useT();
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
        if (p === "prompt" || p === "denied") missing.add(s.label);
      }
      return { missing, now: Date.now() };
    },
    { missing: new Set<string>(), now: 0 },
    { tables: ["sources", "handles"], throttleMs: 2000 },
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

  return (
    <section
      aria-labelledby="status-h"
      className={cn(
        "mb-8 grid gap-3 rounded-2xl border p-4 shadow-(--shadow-card)",
        tone === "attention" ? "border-warning/40 bg-warning/5" : "bg-card",
      )}
    >
      <div className="flex items-start gap-3">
        <Icon
          aria-hidden="true"
          className={cn(
            "mt-0.5 size-5 shrink-0",
            tone === "ok" && "text-success",
            tone === "working" && "animate-spin text-primary motion-reduce:animate-none",
            tone === "attention" && "text-warning-foreground",
          )}
        />
        <div className="grid gap-0.5">
          <h2 id="status-h" className="font-medium">
            {tone === "ok"
              ? t("status.ok")
              : tone === "working"
                ? t("status.working", { count: health.waiting })
                : t("status.attention", { count: issues.length })}
          </h2>
          <p className="text-sm text-muted-foreground">
            {health.lastFinishedAt
              ? t("status.lastUpload", { when: ago(health.lastFinishedAt) })
              : t("status.noUploads")}
          </p>
        </div>
      </div>
      {issues.length ? (
        <ul className="grid gap-2 text-sm">
          {issues.map((issue, i) => (
            <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="min-w-0 flex-1 text-pretty">
                {issue.kind === "permission"
                  ? t("status.permission", { name: issue.label })
                  : issue.kind === "stale"
                    ? t("status.stale", { name: issue.label, when: ago(issue.since) })
                    : issue.kind === "failed"
                      ? t("status.failed", { count: issue.count })
                      : issue.kind === "paused"
                        ? t("status.paused")
                        : t(issue.reason === "wifi" ? "dock.waitWifi" : "dock.waitBattery")}
              </span>
              {issue.kind === "failed" ? (
                <Button size="sm" variant="outline" onClick={() => void uploadEngine.retryFailed()}>
                  <RotateCcw aria-hidden="true" />
                  {t("upload.retry")}
                </Button>
              ) : issue.kind === "paused" ? (
                <Button size="sm" variant="outline" onClick={() => uploadEngine.resume()}>
                  {t("upload.resume")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
