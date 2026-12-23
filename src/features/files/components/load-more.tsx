"use client";

import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";

const PAGE = 120;

/** Adds the next page of rows before the end is reached. */
export function LoadMore({ onReach }: { onReach: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const reach = useEffectEvent(onReach);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && reach(), {
      rootMargin: "900px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <div ref={ref} className="h-px" />;
}

/** A long list drawn a page at a time: the rows to show, and what goes under them to get more. */
export function usePages<T>(items: readonly T[]): { shown: T[]; more: ReactNode } {
  const [limit, setLimit] = useState(PAGE);
  return {
    shown: items.slice(0, limit),
    more: items.length > limit ? <LoadMore key={limit} onReach={() => setLimit(limit + PAGE)} /> : null,
  };
}
