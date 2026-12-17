"use client";

import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** A few choices side by side, one of them on. `iconOnly` hides the words (they stay for screen readers). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  iconOnly = false,
  className,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; icon?: LucideIcon }[];
  onChange: (value: T) => void;
  iconOnly?: boolean;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("flex rounded-lg bg-muted p-0.5", className)}>
      {options.map(({ value: v, label: text, icon: Icon }) => {
        const on = v === value;
        return (
          <button
            key={v}
            type="button"
            aria-pressed={on}
            aria-label={iconOnly ? text : undefined}
            title={iconOnly ? text : undefined}
            onClick={() => onChange(v)}
            className={cn(
              "flex h-[calc(var(--control-h-sm)-0.25rem)] flex-1 items-center justify-center gap-1.5 rounded-md text-sm whitespace-nowrap transition-[background-color,color,box-shadow] duration-(--motion-fast) outline-none focus-visible:ring-2 focus-visible:ring-ring",
              iconOnly ? "w-8" : "px-3",
              on
                ? "bg-card font-medium text-foreground shadow-[0_1px_2px_oklch(0_0_0/0.12)] dark:bg-accent"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {Icon ? <Icon aria-hidden="true" className="size-4" /> : null}
            {iconOnly ? null : text}
          </button>
        );
      })}
    </div>
  );
}
