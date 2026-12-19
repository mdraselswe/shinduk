"use client";

import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Action } from "@/components/ui/action-menu";
import { formatBytes } from "@/features/library";
import { useRootFlag } from "@/hooks/use-root-flag";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import type { Selection } from "../use-selection";

/**
 * While files are chosen. Phone: the count takes over the top bar and the
 * actions take the place of the tabs, under the thumb. Desktop: one bar
 * floating at the bottom of the content.
 */
export function SelectionBar({ selection, actions }: { selection: Selection; actions: readonly Action[] }) {
  const t = useT();
  const count = selection.ids.size;
  useRootFlag("selecting", count > 0);
  if (!count) return null;
  const size = formatBytes(selection.entries.reduce((n, f) => n + f.size, 0));
  return (
    <div role="toolbar" aria-label={t("files.selected", { count })}>
      {/* Phone */}
      <div className="fixed inset-x-0 top-0 z-50 appear bg-background pt-(--safe-t) shadow-[0_10px_20px_-18px_oklch(0.2_0.03_260/0.5)] md:hidden">
        <div className="flex h-15 items-center gap-1 px-2.5">
          <Button
            variant="ghost"
            size="icon"
            onClick={selection.clear}
            aria-label={t("files.clearSelection")}
          >
            <X aria-hidden="true" className="size-5.5" />
          </Button>
          <p aria-live="polite" className="min-w-0 flex-1 truncate text-lg font-bold tracking-[-0.02em] nums">
            {t("files.selected", { count })}
          </p>
          <Button variant="ghost" className="text-primary" onClick={selection.selectAll}>
            {t("files.selectAll")}
          </Button>
        </div>
      </div>
      <div className="fixed inset-x-4 bottom-[calc(var(--safe-b)+0.75rem)] z-50 mx-auto max-w-md appear-up rounded-3xl bg-bar p-1.5 text-scrim-foreground shadow-(--shadow-overlay) md:hidden">
        <div className="flex">
          {actions.map((a) => {
            const Icon = a.icon;
            return (
              <button
                key={a.key}
                type="button"
                disabled={a.disabled}
                onClick={a.onSelect}
                className={cn(
                  "grid h-13 min-w-0 flex-auto content-center justify-items-center gap-1 rounded-2xl px-0.5 text-[0.6875rem] leading-4 font-semibold outline-none focus-visible:bg-scrim-foreground/12 active:bg-scrim-foreground/12 disabled:opacity-50",
                  a.destructive && "text-bar-danger",
                )}
              >
                {Icon ? <Icon aria-hidden="true" className="size-5" /> : null}
                <span className="w-full truncate">{a.label}</span>
              </button>
            );
          })}
        </div>
      </div>
      {/* Desktop */}
      <div className="pointer-events-none fixed right-0 bottom-6 left-(--side-w) z-40 hidden justify-center px-4 md:flex">
        <div className="pointer-events-auto flex appear-up items-center gap-1 rounded-2xl bg-popover p-2 shadow-(--shadow-overlay)">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={selection.clear}
            aria-label={t("files.clearSelection")}
            title={t("files.clearSelection")}
          >
            <X aria-hidden="true" />
          </Button>
          <p className="flex h-(--control-h-sm) items-center rounded-(--control-radius) face px-4 text-sm font-semibold whitespace-nowrap nums">
            {t("files.selected", { count })}
            <span className="ml-2 font-medium">{size}</span>
          </p>
          <Button variant="ghost" size="sm" onClick={selection.selectAll}>
            {t("files.selectAll")}
          </Button>
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
          {actions.map((a) => {
            const Icon = a.icon;
            return (
              <Button
                key={a.key}
                variant="ghost"
                size="sm"
                disabled={a.disabled}
                onClick={a.onSelect}
                className={cn(
                  a.destructive && "text-destructive hover:bg-destructive/10 hover:text-destructive",
                )}
              >
                {Icon ? <Icon aria-hidden="true" /> : null}
                {a.label}
              </Button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
