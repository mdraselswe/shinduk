"use client";

import {
  CircleAlert,
  FolderSearch,
  KeyRound,
  Link2,
  LockKeyhole,
  RotateCcw,
  Trash2,
  Upload,
  type LucideIcon,
} from "lucide-react";
import { IconTile, type Tone } from "@/components/app/icon-tile";
import type { ActivityEntry } from "@/features/library";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { useT } from "@/i18n/client";
import type { MessageKey } from "@/i18n";

/** "scan:Photos" → t("activity.scan", { name: "Photos", count }) */
function useActivityText(): (a: ActivityEntry) => string {
  const t = useT();
  return (a) => {
    const [key = "", ...rest] = a.text.split(":");
    const name = rest.join(":");
    const full = `activity.${key}` as MessageKey;
    try {
      const text = t(full, { name, count: a.count ?? 0 });
      return text === full ? a.text : text;
    } catch {
      return a.text;
    }
  };
}

const LOOK: Record<ActivityEntry["kind"], [LucideIcon, Tone]> = {
  upload: [Upload, 1],
  scan: [FolderSearch, 1],
  share: [Link2, 2],
  restore: [RotateCcw, 1],
  vault: [LockKeyhole, 4],
  signin: [KeyRound, 3],
  delete: [Trash2, 5],
  error: [CircleAlert, "danger"],
};

/** What happened lately, newest first, joined by a line. */
export function ActivityList({ entries }: { entries: readonly ActivityEntry[] }) {
  const t = useT();
  const ago = useRelativeTime();
  const textOf = useActivityText();
  if (entries.length === 0)
    return <p className="text-sm text-muted-foreground">{t("settings.noActivity")}</p>;
  return (
    <ol className="grid">
      {entries.map((a) => {
        const [icon, tone] = LOOK[a.kind];
        return (
          <li
            key={a.id ?? a.at}
            className="relative flex gap-3.5 pb-4.5 not-last:before:absolute not-last:before:top-11 not-last:before:bottom-0.5 not-last:before:left-5 not-last:before:w-px not-last:before:bg-border last:pb-0"
          >
            <IconTile icon={icon} tone={tone} iconClassName="size-4.5" />
            <span className="grid min-w-0 flex-1 content-center gap-0.5 text-sm">
              <span className="font-medium text-pretty wrap-anywhere">{textOf(a)}</span>
              <span className="text-xs text-muted-foreground nums">{ago(a.at)}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
