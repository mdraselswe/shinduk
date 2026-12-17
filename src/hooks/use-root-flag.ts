"use client";

import { useLayoutEffect } from "react";

/**
 * Marks <html> with `data-<name>` while `on`, for styles that depend on
 * something elsewhere on the page. Cheaper than `html:has(…)`, which the
 * browser checks again each time anything on the page changes, so also while
 * scrolling a long list.
 */
export function useRootFlag(name: "app" | "dock" | "selecting", on: boolean): void {
  useLayoutEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    root.setAttribute(`data-has-${name}`, "");
    return () => root.removeAttribute(`data-has-${name}`);
  }, [name, on]);
}
