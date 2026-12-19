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
        "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-(--control-radius) px-4 text-[0.84375rem] font-semibold whitespace-nowrap shadow-(--shadow-control) transition-[background-color,color,scale] duration-(--motion-fast) outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-95 pointer-coarse:h-10 pointer-coarse:px-4.5",
        on
          ? "bg-foreground text-background"
          : "bg-card text-muted-foreground hover:text-foreground in-data-[slot=dialog-content]:bg-muted in-data-[slot=dialog-content]:shadow-none in-data-[slot=popover-content]:bg-muted in-data-[slot=popover-content]:shadow-none",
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
        "-mx-4 no-scrollbar flex gap-2 overflow-x-auto overscroll-x-contain px-4 pt-1 pb-3 md:mx-0 md:flex-wrap md:px-0",
        className,
      )}
      {...props}
    />
  );
}
