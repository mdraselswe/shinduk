"use client";

import { useSyncExternalStore } from "react";

/** True while a media query matches. False on the server and during hydration. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", cb);
      return () => media.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Phone layout: bottom tabs and sheets. The same edge as Tailwind's `md`. */
export const usePhone = () => useMedia("(width < 48rem)");
