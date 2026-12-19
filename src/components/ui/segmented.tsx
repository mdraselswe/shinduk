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
    <div
      role="group"
      aria-label={label}
      className={cn("flex rounded-(--control-radius) bg-muted p-1", className)}
    >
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
              "flex h-[calc(var(--control-h)-0.5rem)] flex-1 items-center justify-center gap-1.5 rounded-[calc(var(--control-radius)-3px)] text-[0.84375rem] font-semibold whitespace-nowrap transition-[background-color,color,box-shadow] duration-(--motion-fast) outline-none focus-visible:ring-2 focus-visible:ring-ring",
              iconOnly ? "w-10" : "px-3.5",
              on
                ? "bg-card text-foreground shadow-(--shadow-control) dark:bg-accent"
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
