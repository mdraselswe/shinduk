"use client";

import { ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";

/**
 * The frame of every app screen.
 * Phone: one bar with a large title beside the screen's buttons; the title
 * shrinks and a hairline appears once the content scrolls under it.
 * Desktop: a toolbar with the title on the left and the screen's tools on the right.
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
    const height = bar.current?.offsetHeight ?? 52;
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
          "sticky top-0 z-30 border-b bg-background pt-(--safe-t) transition-[border-color] duration-(--motion-fast)",
          !folded && "max-md:border-transparent",
        )}
      >
        <div className="flex h-13 items-center gap-2 px-2 md:h-(--bar-h) md:gap-3 md:px-6">
          {onBack ? (
            <Button
              variant="ghost"
              size="icon"
              onClick={onBack}
              aria-label={t("common.back")}
              className="md:-ml-2"
            >
              <ChevronLeft aria-hidden="true" className="size-6 md:size-5" />
            </Button>
          ) : null}
          <h1
            className={cn(
              "min-w-0 flex-1 truncate font-semibold md:flex-none md:text-base md:tracking-[-0.01em]",
              onBack
                ? "max-md:text-[1.0625rem] max-md:tracking-[-0.01em]"
                : "max-md:origin-left max-md:pl-2 max-md:text-[1.625rem] max-md:tracking-[-0.022em] max-md:transition-[scale] max-md:duration-(--motion-base)",
              !onBack && folded && "max-md:scale-[0.66]",
            )}
          >
            {title}
          </h1>
          {tools ? <div className="hidden min-w-0 flex-1 items-center gap-2 md:flex">{tools}</div> : null}
          {actions ? (
            <div className="ml-auto flex shrink-0 items-center gap-1 md:gap-2">{actions}</div>
          ) : null}
        </div>
      </header>
      <div
        className={cn(
          "w-full px-4 pb-8 md:px-6 md:pt-6",
          width === "wide" && "mx-auto max-w-6xl",
          width === "narrow" && "mx-auto max-w-3xl",
          flush && "max-md:px-0",
        )}
      >
        <div ref={top} aria-hidden="true" className="h-2 md:hidden" />
        {sub ? (
          <p
            className={cn(
              "mb-4 max-w-2xl text-[0.9375rem] text-pretty text-muted-foreground md:mb-5 md:text-sm",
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
