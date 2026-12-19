"use client";

import { ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";

/**
 * The frame of every app screen.
 * One bar with a large title beside the screen's buttons, clear at the top of
 * the page (the light behind it shows) and solid with a soft shadow once the
 * content scrolls under it. On a phone the title shrinks then. Opening a
 * screen fades its content in and lets it rise a little.
 */
export function Screen({
  title,
  sub,
  onBack,
  actions,
  tools,
  width = "full",
  flush = false,
  children,
}: {
  title: string;
  sub?: string;
  onBack?: () => void;
  /** Buttons at the right of the bar, at every size. */
  actions?: ReactNode;
  /** Desktop only: search and filters in the toolbar. */
  tools?: ReactNode;
  /** How wide the content may grow on a big window. */
  width?: "full" | "wide" | "narrow";
  /** Content runs to the edges on a phone (photos). */
  flush?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const bar = useRef<HTMLElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState(false);

  useEffect(() => {
    const mark = top.current;
    if (!mark || typeof IntersectionObserver === "undefined") return;
    // Folded as soon as the top of the content goes under the bar.
    const height = bar.current?.offsetHeight ?? 60;
    const io = new IntersectionObserver(([entry]) => setFolded(entry ? !entry.isIntersecting : false), {
      rootMargin: `-${height - 1}px 0px 0px 0px`,
    });
    io.observe(mark);
    return () => io.disconnect();
  }, []);

  return (
    <>
      <header
        ref={bar}
        className={cn(
          "sticky top-0 z-30 pt-(--safe-t) transition-[background-color,box-shadow] duration-(--motion-fast)",
          folded && "bg-background shadow-[0_10px_20px_-18px_oklch(0.2_0.03_260/0.5)]",
        )}
      >
        <div className="flex h-15 appear items-center gap-2 px-2.5 md:h-(--bar-h) md:gap-4 md:px-8 lg:pl-5">
          {onBack ? (
            <Button
              variant="ghost"
              size="icon"
              onClick={onBack}
              aria-label={t("common.back")}
              className="bg-card shadow-(--shadow-control)"
            >
              <ChevronLeft aria-hidden="true" className="size-6 md:size-5" />
            </Button>
          ) : null}
          <h1
            className={cn(
              "min-w-0 flex-1 truncate font-bold md:flex-none md:text-[1.75rem] md:tracking-[-0.035em]",
              onBack
                ? "max-md:text-lg max-md:tracking-[-0.02em]"
                : "max-md:origin-left max-md:pl-2 max-md:text-[1.75rem] max-md:tracking-[-0.035em] max-md:transition-[scale] max-md:duration-(--motion-base)",
              !onBack && folded && "max-md:scale-[0.7]",
            )}
          >
            {title}
          </h1>
          {tools ? <div className="hidden min-w-0 flex-1 items-center gap-2 md:flex">{tools}</div> : null}
          {actions ? (
            <div className="ml-auto flex shrink-0 items-center gap-1.5 pr-1.5 md:gap-2 md:pr-0">
              {actions}
            </div>
          ) : null}
        </div>
      </header>
      <div
        className={cn(
          "w-full screen-in px-4 pb-8 md:px-8 md:pt-1 lg:pl-5",
          width === "wide" && "max-w-[86rem]",
          width === "narrow" && "max-w-4xl",
          flush && "max-md:px-0",
        )}
      >
        <div ref={top} aria-hidden="true" className="h-1" />
        {sub ? (
          <p
            className={cn(
              "mb-4 max-w-2xl text-[0.9375rem] text-pretty text-muted-foreground md:mb-6",
              flush && "max-md:px-4",
            )}
          >
            {sub}
          </p>
        ) : null}
        {children}
      </div>
    </>
  );
}
