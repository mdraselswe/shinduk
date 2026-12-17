"use client";

import { ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";

/**
 * The frame of every app screen.
 * Phone: a large title that folds into the thin bar as it scrolls away.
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
  const heading = useRef<HTMLHeadingElement>(null);
  const [folded, setFolded] = useState(false);

  useEffect(() => {
    const el = heading.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setFolded(entry ? !entry.isIntersecting : false), {
      rootMargin: "-52px 0px 0px 0px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <>
      <header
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
          <p
            aria-hidden="true"
            className={cn(
              "min-w-0 flex-1 truncate text-[1.0625rem] font-semibold tracking-[-0.01em] transition-[opacity,translate] duration-(--motion-base) md:flex-none md:text-base",
              !onBack && "max-md:pl-2",
              !folded && "max-md:translate-y-1.5 max-md:opacity-0",
            )}
          >
            {title}
          </p>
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
        <div className={cn("pt-0.5 pb-4 md:sr-only", flush && "max-md:px-4")}>
          <h1
            ref={heading}
            className="text-[1.75rem] leading-tight font-semibold tracking-[-0.022em] break-words"
          >
            {title}
          </h1>
          {sub ? <p className="mt-1 text-[0.9375rem] text-pretty text-muted-foreground">{sub}</p> : null}
        </div>
        {sub ? (
          <p
            aria-hidden="true"
            className="mb-5 hidden max-w-2xl text-sm text-pretty text-muted-foreground md:block"
          >
            {sub}
          </p>
        ) : null}
        {children}
      </div>
    </>
  );
}
