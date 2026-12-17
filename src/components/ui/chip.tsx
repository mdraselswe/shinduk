"use client";

import type { LucideIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** A filter that is on or off, in a row that scrolls sideways (ChipRow). */
export function Chip({
  on,
  icon: Icon,
  children,
  className,
  ...props
}: ComponentProps<"button"> & { on: boolean; icon?: LucideIcon }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm whitespace-nowrap transition-colors duration-(--motion-fast) outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-9 pointer-coarse:px-3.5",
        on
          ? "bg-foreground font-medium text-background"
          : "bg-muted text-foreground hover:bg-accent active:bg-accent",
        className,
      )}
      {...props}
    >
      {Icon ? <Icon aria-hidden="true" className="size-3.5" /> : null}
      {children}
    </button>
  );
}

export function ChipRow({ label, className, ...props }: ComponentProps<"div"> & { label: string }) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "-mx-4 no-scrollbar flex gap-2 overflow-x-auto overscroll-x-contain px-4 py-1 md:mx-0 md:flex-wrap md:px-0",
        className,
      )}
      {...props}
    />
  );
}
