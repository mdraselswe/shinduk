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
      <div className="fixed inset-x-0 top-0 z-50 appear border-b bg-background pt-(--safe-t) md:hidden">
        <div className="flex h-13 items-center gap-1 px-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={selection.clear}
            aria-label={t("files.clearSelection")}
          >
            <X aria-hidden="true" className="size-5.5" />
          </Button>
          <p aria-live="polite" className="min-w-0 flex-1 truncate text-[1.0625rem] font-semibold nums">
            {t("files.selected", { count })}
          </p>
          <Button variant="ghost" className="text-primary" onClick={selection.selectAll}>
            {t("files.selectAll")}
          </Button>
        </div>
      </div>
      <div className="fixed inset-x-0 bottom-0 z-50 appear border-t bg-background pb-(--safe-b) md:hidden">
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
                  "grid h-(--tabs-h) flex-1 content-center justify-items-center gap-1 px-1 text-[0.6875rem] leading-4 font-medium outline-none focus-visible:bg-muted active:bg-muted disabled:opacity-50",
                  a.destructive && "text-destructive",
                )}
              >
                {Icon ? <Icon aria-hidden="true" className="size-5.5" /> : null}
                <span className="w-full truncate">{a.label}</span>
              </button>
            );
          })}
        </div>
      </div>
      {/* Desktop */}
      <div className="pointer-events-none fixed right-0 bottom-6 left-16 z-40 hidden justify-center px-4 md:flex lg:left-62">
        <div className="pointer-events-auto flex appear-up items-center gap-0.5 rounded-xl bg-popover p-1.5 shadow-(--shadow-overlay)">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={selection.clear}
            aria-label={t("files.clearSelection")}
            title={t("files.clearSelection")}
          >
            <X aria-hidden="true" />
          </Button>
          <p className="px-1.5 text-sm font-medium whitespace-nowrap nums">
            {t("files.selected", { count })}
            <span className="ml-2 font-normal text-muted-foreground">{size}</span>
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
